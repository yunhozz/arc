import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as claude from '../../lib/watch/normalize-claude.mjs';
import {createClaudeState,parseClaudeHead,parseClaudeAgentMeta,normalizeClaudeLine} from '../../lib/watch/normalize-claude.mjs';
const fixture = name => fs.readFileSync(new URL(`./fixtures/watch/${name}.jsonl`,import.meta.url),'utf8').trim().split('\n').map(JSON.parse);
const assistant = (content, state=createClaudeState(), extra={}) => normalizeClaudeLine({type:'assistant',message:{content,...extra}},state);
const user = (content, state=createClaudeState(), extra={}) => normalizeClaudeLine({type:'user',message:{content},...extra},state);
const tool = (name,input={}) => assistant([{type:'tool_use',id:'id',name,input}]);
const arcTool = (name,input) => tool(`mcp__arc__arc_${name}`,input);

test('Claude ARC calls display identifying arguments after ToolSearch', () => {
  const name = 'mcp__arc__arc_prepare_dispatch';
  const state = createClaudeState();
  assert.deepEqual(assistant([
    {type:'tool_use',id:'search',name:'ToolSearch',input:{query:`select:${name}`}},
    {type:'tool_use',id:'arc-call',name,input:{platform:'codex',cwd:'/w',workflow:'mcp-server-20261214',
      input:{role:'arc_implementer',taskId:'T3',brief:'private'}}},
  ],state), [
    {kind:'tool',tool:'ToolSearch'},
    {kind:'tool',tool:'arc',text:'prepare-dispatch · platform codex · workflow mcp-server-20261214 · role arc_implementer · task T3'},
  ]);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'arc-call',content:'private result'}],state), []);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'arc-call',is_error:true,content:'private error'}],state), [
    {kind:'tool_failed',tool:name},
  ]);
});

test('ARC handoff names preserve the subcommand and identifier order', () => {
  assert.deepEqual(arcTool('handoff_record_write', {}), [
    {kind:'tool',tool:'arc',text:'handoff-record write'},
  ]);
  assert.deepEqual(arcTool('handoff_record_save_revision', {input:{expectedRevision:7,name:'handoff',
    event:'ready',dispatchId:'D1',requestId:'R1'},slug:'demo'}), [
    {kind:'tool',tool:'arc',text:'handoff-record save-revision · slug demo · request R1 · dispatch D1 · event ready · name handoff · revision 7'},
  ]);
});

test('ARC excludes top-level and nested keys outside the display allowlist', () => {
  assert.deepEqual(arcTool('prepare_dispatch', {cwd:'/w',waitMs:100,role:'wrong-source',
    input:{brief:'private-brief',content:'private-content',allowedPaths:['/private'],platform:'wrong-source'}}), [
    {kind:'tool',tool:'arc',text:'prepare-dispatch'},
  ]);
});

test('ARC omits non-identifier values and displays integers', () => {
  assert.deepEqual(arcTool('status', {platform:{name:'codex'},workflow:'a'.repeat(65),slug:1.5,
    input:{taskId:'a b',expectedRevision:7,event:'end\n',role:true,requestId:'a'.repeat(64)}}), [
    {kind:'tool',tool:'arc',text:`status · request ${'a'.repeat(64)} · revision 7`},
  ]);
});

test('ARC masks token-shaped identifiers before clipping the text to 200 code points', () => {
  const token = 'sk-abcdefghijklmnopqrst';
  const args = {platform:token,workflow:'a'.repeat(64),slug:'b'.repeat(64),input:{role:'c'.repeat(64)}};
  const fullText = claude.arcMcpCallText('arc_status', args);
  assert.equal(fullText,`arc status · platform *** · workflow ${'a'.repeat(64)} · slug ${'b'.repeat(64)} · role ${'c'.repeat(18)}…`);
  assert.equal([...fullText].length,200);
  const [event] = arcTool('status', args);
  assert.equal(event.tool,'arc');
  assert.equal(event.text,fullText.slice('arc '.length));
});

test('bridge shell calls are shown as commands', () => {
  const name = 'mcp__bridge_shell__run';
  assert.deepEqual(tool(name,{command:'npm.cmd test',shell:'cmd'}),[{kind:'command',text:'npm.cmd test'}]);
  assert.deepEqual(tool(name,{argv:['node','--test','a.mjs']}),[{kind:'command',text:'node --test a.mjs'}]);
  for (const input of [null,{},{command:7},{command:''},{command:['npm.cmd','test']},{argv:'node a.mjs'},{argv:{0:'node'}},
    {argv:['node',7]},{argv:[null]},{argv:[]}]) {
    assert.deepEqual(tool(name,input),[{kind:'tool',tool:name}],JSON.stringify(input));
  }
});

test('Skill call with args is a skill tool event', () => {
 assert.deepEqual(normalizeClaudeLine({type:'assistant',timestamp:'raw',message:{content:[
  {type:'tool_use',id:'s1',name:'Skill',input:{skill:'arc',args:'x'}},
 ]}},createClaudeState()),[{kind:'tool',tool:'Skill',skill:'arc',text:'x',ts:'raw'}]);
 for (const args of ['',undefined,42]) {
  assert.deepEqual(tool('Skill',{skill:'arc',args}),[{kind:'tool',tool:'Skill',skill:'arc'}]);
 }
});
test('plugin skill keeps the prefix as plugin', () => {
 assert.deepEqual(tool('Skill',{skill:'anthropic-skills:docs'}),
  [{kind:'tool',tool:'Skill',skill:'anthropic-skills:docs',plugin:'anthropic-skills'}]);
 assert.deepEqual(tool('Skill',{skill:':docs'}),[{kind:'tool',tool:'Skill',skill:':docs'}]);
});
test('failed Skill carries skill and plugin', () => {
 for (const [skill,fields] of [['arc',{skill:'arc'}],
  ['anthropic-skills:docs',{skill:'anthropic-skills:docs',plugin:'anthropic-skills'}]]) {
  const state=createClaudeState();
  assistant([{type:'tool_use',id:'s1',name:'Skill',input:{skill,args:'private args'}}],state);
  assert.equal(state.tools.get('s1'),'Skill');
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'s1',is_error:true,content:'private result'}],state),
   [{kind:'tool_failed',tool:'Skill',...fields}]);
 }
 const state=createClaudeState();
 for(let i=0;i<600;i++) assistant([{type:'tool_use',id:`s${i}`,name:'Skill',input:{skill:`skill-${i}`}}],state);
 assert.deepEqual(user([{type:'tool_result',tool_use_id:'s0',is_error:true}],state),[{kind:'tool_failed'}]);
 assert.deepEqual(user([{type:'tool_result',tool_use_id:'s599',is_error:true}],state),
  [{kind:'tool_failed',tool:'Skill',skill:'skill-599'}]);
});
test('Skill without input.skill stays plain', () => {
 for (const input of [{},{skill:null},{skill:42}]) {
  assert.deepEqual(tool('Skill',input),[{kind:'tool',tool:'Skill'}]);
 }
});
test('Read of ARC SKILL.md emits one skill tool event without the path', () => {
 for (const file_path of ['/a/.claude/skills/arc/SKILL.md','skills/arc/SKILL.md']) {
  assert.deepEqual(tool('Read',{file_path}),[{kind:'tool',tool:'Read',skill:'arc'}]);
 }
});
test('Read outside the ARC skill path keeps the ordinary tool event', () => {
 for (const file_path of ['skills/other/SKILL.md','my-skills/arc/SKILL.md','skills/arc/SKILL.md.bak']) {
  assert.deepEqual(tool('Read',{file_path}),[{kind:'tool',tool:'Read',text:file_path}]);
 }
 assert.deepEqual(tool('Read',{path:'skills/arc/SKILL.md'}),
  [{kind:'tool',tool:'Read',text:'skills/arc/SKILL.md'}]);
 assert.deepEqual(tool('Write',{file_path:'skills/arc/SKILL.md'}),[]);
 assert.deepEqual(tool('Edit',{file_path:'skills/arc/SKILL.md'}),[]);
});
test('Bash ARC skill reads emit one skill tool event before the command', () => {
 for (const command of [
  'cat ~/.claude/skills/arc/SKILL.md',
  'cat "$HOME/.claude/skills/arc/SKILL.md"',
  'cd x && cat /a/.claude/skills/arc/SKILL.md',
  "cat a; sed -n '1,80p' ~/.claude/skills/arc/SKILL.md",
  'head -50 ~/.claude/skills/arc/SKILL.md | cut -c1-200',
  'cat skills/arc/SKILL.md; head skills/arc/SKILL.md',
 ]) {
  assert.deepEqual(tool('Bash',{command}),[
   {kind:'tool',tool:'Bash',skill:'arc'},{kind:'command',text:command},
  ],command);
 }
});
test('Bash ARC skill reads survive file descriptor and combined output redirects', () => {
 for (const command of [
  'cat ~/.claude/skills/arc/SKILL.md 2>&1',
  'cat ~/.claude/skills/arc/SKILL.md 2>&1 | head',
  'cat ~/.claude/skills/arc/SKILL.md &> /tmp/x',
  '0<&3 cat ~/.claude/skills/arc/SKILL.md',
 ]) {
  assert.deepEqual(tool('Bash',{command}),[
   {kind:'tool',tool:'Bash',skill:'arc'},{kind:'command',text:command},
  ],command);
 }
});
test('Bash mentions of ARC SKILL.md outside file operands stay command events', () => {
 for (const command of [
  'cat skills/other/SKILL.md','cat my-skills/arc/SKILL.md','cat skills/arc/SKILL.md.bak',
  'cat > ~/.claude/skills/arc/SKILL.md <<EOF',
  "sed -i 's/a/b/' skills/arc/SKILL.md",'grep a skills/arc/SKILL.md',
  'ls skills/arc/SKILL.md','echo skills/arc/SKILL.md','wc skills/arc/SKILL.md',
  'echo x >& skills/arc/SKILL.md','cat a >& skills/arc/SKILL.md','cat a &> skills/arc/SKILL.md',
  'echo "cat ~/.claude/skills/arc/SKILL.md"',
  'echo "text; cat ~/.claude/skills/arc/SKILL.md"',
  "cat > note <<'EOF'\ncat ~/.claude/skills/arc/SKILL.md\nEOF",
  "sed -n 'skills/arc/SKILL.md' other",'head -n skills/arc/SKILL.md',
 ]) {
  assert.deepEqual(tool('Bash',{command}),[{kind:'command',text:command}],command);
 }
});
test('observed slash command yields one skill event', () => {
 const state=createClaudeState();
 const events=fixture('claude-slash-command').flatMap(line=>normalizeClaudeLine(line,state));
 assert.deepEqual(events.filter(event=>event.kind==='tool'),[
  {kind:'tool',tool:'/find-skills',skill:'find-skills',
   text:'테스트용 호출입니다. 도구를 쓰지 말고 한 문장으로만 답하세요.',ts:'2026-11-15T11:57:34.341Z'},
 ]);
 assert.equal(events.filter(event=>event.kind==='user').length,0);
 assert.doesNotMatch(JSON.stringify(events),/Base directory|# Find Skills|\/home\/u\/\.claude\/skills/);
});
test('builtin slash command without injection is not a skill', () => {
 for (const next of [{type:'user',message:{content:'hello'}},
  {type:'assistant',message:{content:[{type:'text',text:'hello'}]}}]) {
  const state=createClaudeState();
  const events=user('<command-name>/clear</command-name>',state);
  events.push(...normalizeClaudeLine(next,state));
  events.push(...user('Base directory for this skill: /private/path',state,{isMeta:true}));
  assert.equal(events.filter(event=>event.kind==='tool').length,0);
  assert.deepEqual(events,[{kind:next.type==='user' ? 'user' : 'agent',text:'hello'}]);
 }
});
test('slash pending survives attachment lines', () => {
 const state=createClaudeState();
 assert.deepEqual(user([{type:'text',text:'<command-name>/anthropic-skills:docs</command-name>'},
  {type:'text',text:'<command-args>first\nsecond</command-args>'}],state),[]);
 assert.deepEqual(normalizeClaudeLine({type:'attachment',attachment:{type:'file'}},state),[]);
 assert.deepEqual(user([{type:'text',text:'Base directory for this skill: /private/path\n# Secret body'}],state,{isMeta:true}),
  [{kind:'tool',tool:'/anthropic-skills:docs',skill:'anthropic-skills:docs',plugin:'anthropic-skills',text:'first\nsecond'}]);
 assert.deepEqual(user('Base directory for this skill: /private/path',state,{isMeta:true}),[]);
 for (const args of ['', '<command-args> \n </command-args>']) {
  user(`<command-name>/arc</command-name>${args}`,state);
  assert.deepEqual(user('Base directory for this skill: /private/path',state,{isMeta:true}),
   [{kind:'tool',tool:'/arc',skill:'arc'}]);
 }
});
test('plugin MCP tool name yields plugin', () => {
 for (const [name,fields] of [['mcp__plugin_p_srv__t',{plugin:'p'}],
  ['mcp__plugin_p__t',{}],['mcp__srv__t',{}],['mcp__plugin__t',{}],['mcp__plugin_p_srv',{}]]) {
  assert.deepEqual(tool(name,{query:'private input'}),[{kind:'tool',tool:name,...fields}]);
 }
});

test('claudeLineCwd returns string cwd only', () => {
 assert.equal(typeof claude.claudeLineCwd,'function');
 assert.equal(claude.claudeLineCwd({cwd:'/r'}),'/r');
 for (const obj of [{cwd:1},{cwd:''},{},null,[]]) assert.equal(claude.claudeLineCwd(obj),undefined);
});
test('Bash deletion paths use state.cwd when the line has no cwd', () => {
 const state=createClaudeState();
 assert.equal(state.cwd,undefined);
 state.cwd='/r/wt';
 assistant([{type:'tool_use',id:'b1',name:'Bash',input:{command:'rm a.txt'}}],state);
 assert.deepEqual(user([{type:'tool_result',tool_use_id:'b1'}],state),[{kind:'file_delete',paths:['/r/wt/a.txt']}]);
});

for (const marker of ['[Request interrupted by user]','[Request interrupted by user for tool use]']) {
 test(`user interrupt ${marker} ends the turn`, () => {
  assert.deepEqual(user([{type:'text',text:marker}]),[{kind:'turn_end',text:'interrupted by user'}]);
  assert.deepEqual(user([{type:'text',text:` \n${marker}\t`}],undefined,{timestamp:'raw'}),
   [{kind:'turn_end',text:'interrupted by user',ts:'raw'}]);
 });
}
test('ordinary user text and interrupt markers alongside other words stay user events', () => {
 for (const text of ['hello','before [Request interrupted by user]','[Request interrupted by user for tool use] after']) {
  assert.deepEqual(user([{type:'text',text}]),[{kind:'user',text}]);
 }
});
test('user interruption preserves tool failures on the same line', () => {
 const state=createClaudeState();
 assistant([{type:'tool_use',id:'t1',name:'Bash',input:{command:'ls'}}],state);
 assert.deepEqual(user([{type:'tool_result',tool_use_id:'t1',is_error:true},
  {type:'text',text:'[Request interrupted by user]'}],state),
  [{kind:'tool_failed',tool:'Bash'},{kind:'turn_end',text:'interrupted by user'}]);
});

test('head finds the first line with cwd', () => {
 const head=fixture('claude-main').map(parseClaudeHead).find(Boolean);
 assert.deepEqual(head,{sessionId:'00000052-0000-7000-8000-000000000052',cwd:'/tmp/arc-watch-fixture/repo',entrypoint:'cli',version:'2.1.322'});
 assert.equal(parseClaudeHead({sessionId:'s'}),null);
 assert.equal(fixture('claude-bridge').map(parseClaudeHead).find(Boolean).entrypoint,'sdk-cli');
});
test('user text drops meta, tool results and reminder blocks', () => {
 assert.deepEqual(user('hello'),[{kind:'user',text:'hello'}]);
 assert.deepEqual(user('<system-reminder>WATCH_MARKER_reminder</system-reminder>hello'),[{kind:'user',text:'hello'}]);
 assert.deepEqual(user('<system-reminder>WATCH_MARKER_reminder</system-reminder>'),[]);
 assert.deepEqual(user('WATCH_MARKER_meta',undefined,{isMeta:true}),[]);
 assert.deepEqual(user('WATCH_MARKER_tool_output',undefined,{toolUseResult:{}}),[]);
 for(const tag of ['command-name','command-args','local-command-stdout','local-command-stderr','task-notification']) assert.deepEqual(user([{type:'text',text:`<${tag}>WATCH_MARKER_block</${tag}>hello`}]),[{kind:'user',text:'hello'}]);
});
test('unterminated private blocks drop the remaining text', () => {
 const result=user('hello <system-reminder>WATCH_MARKER_reminder');
 assert.deepEqual(result,[{kind:'user',text:'hello '}]);
 assert.doesNotMatch(JSON.stringify(result),/WATCH_MARKER_/);
});
test('unterminated reminder alone produces nothing', () => {
 assert.deepEqual(user('<system-reminder>WATCH_MARKER_reminder'),[]);
});
test('unterminated task notification produces nothing', () => {
 assert.deepEqual(user('<task-notification>WATCH_MARKER_task'),[]);
});
test('unterminated command blocks drop the remaining text', () => {
 for(const tag of ['command-name','command-args','local-command-stdout','local-command-stderr']) {
  assert.deepEqual(user(`before <${tag}>WATCH_MARKER_command`),[{kind:'user',text:'before '}]);
 }
});
test('uppercase unterminated private tags drop the remaining text', () => {
 const result=user('before<TASK-NOTIFICATION>WATCH_MARKER_secret');
 assert.doesNotMatch(JSON.stringify(result),/WATCH_MARKER_/);
 assert.deepEqual(result,[{kind:'user',text:'before'}]);
});
test('private block closing tags match regardless of case', () => {
 assert.deepEqual(user('<System-Reminder>x</SYSTEM-REMINDER>after'),[{kind:'user',text:'after'}]);
});
test('tool failures carry only the tool name', () => {
 const state=createClaudeState(); assistant([{type:'tool_use',id:'t1',name:'Bash',input:{command:'ls'}}],state);
 const result={type:'tool_result',tool_use_id:'t1',is_error:true,content:'WATCH_MARKER_tool_output'};
 assert.deepEqual(user([result],state),[{kind:'tool_failed',tool:'Bash'}]);
 assert.deepEqual(user([{...result,is_error:false}],state),[]);
 for(let i=0;i<600;i++) assistant([{type:'tool_use',id:`t${i}`,name:'Read',input:{}}],state);
 assert.deepEqual(user([result],state),[{kind:'tool_failed'}]);
});
test('assistant blocks map to agent, reasoning, command, spawn, tool', () => {
 assert.deepEqual(assistant([{type:'text',text:'hello'},{type:'thinking',thinking:'plan',signature:'WATCH_MARKER_signature'},{type:'redacted_thinking',data:'WATCH_MARKER_redacted'}]),[{kind:'agent',text:'hello'},{kind:'reasoning',text:'plan'}]);
 assert.deepEqual(assistant([{type:'thinking',thinking:''}]),[]);
 assert.deepEqual(tool('Bash',{command:'a\nb'}),[{kind:'command',text:'a\nb'}]);
 for(const name of ['Edit','MultiEdit','NotebookEdit']) assert.deepEqual(tool(name,{file_path:'/a',notebook_path:'/a',content:'WATCH_MARKER_file'}),[]);
 for(const name of ['Agent','Task']) assert.deepEqual(tool(name,{subagent_type:'arc-routing-planner',description:'Native planner routing demo',prompt:'WATCH_MARKER_prompt'}),[{kind:'spawn',text:'arc-routing-planner: Native planner routing demo'}]);
 for(const [name,key] of [['Read','file_path'],['Grep','pattern'],['Glob','path'],['WebFetch','url'],['WebSearch','query']]) assert.deepEqual(tool(name,{[key]:'target'}),[{kind:'tool',tool:name,text:'target'}]);
 for(const name of ['mcp__srv__tool','Unknown']) assert.deepEqual(tool(name,{query:'WATCH_MARKER_input'}),[{kind:'tool',tool:name}]);
});
test('first model becomes settings once', () => {
 const state=createClaudeState(); assert.deepEqual(assistant([],state,{model:'model-a'}),[{kind:'settings',model:'model-a'}]);
 assert.deepEqual(assistant([],state,{model:'model-b'}),[]);
 assert.deepEqual(assistant([] ,createClaudeState(),{model:'model-c'}),[{kind:'settings',model:'model-c'}]);
});
test('Claude API requests emit only settings when effort changes', () => {
 const state=createClaudeState();
 const request = effort => ({type:'api-request',params:{model:'claude-opus-5-5',output_config:{effort}}});
 const timestamp='2026-12-01T23:57:06.749Z';
 assert.deepEqual(normalizeClaudeLine({...request('medium'),timestamp},state),
  [{kind:'settings',effort:'medium',ts:timestamp}]);
 assert.deepEqual(assistant([],state,{model:'claude-opus-5-5'}),[{kind:'settings',model:'claude-opus-5-5'}]);
 assert.deepEqual(normalizeClaudeLine(request('medium'),state),[]);
 assert.deepEqual(normalizeClaudeLine(request('high'),state),[{kind:'settings',effort:'high'}]);
 assert.deepEqual(normalizeClaudeLine(request('medium'),state),[{kind:'settings',effort:'medium'}]);
});
test('Claude API requests with missing or malformed effort emit nothing', () => {
 const state=createClaudeState();
 for (const fields of [{},{params:null},{params:[]},{params:{}},{params:{output_config:null}},
  ...[{},[],{effort:''},{effort:42},{effort:null}].map(output_config=>({params:{output_config}}))]) {
  assert.deepEqual(normalizeClaudeLine({type:'api-request',...fields},state),[]);
 }
});
test('end_turn and system errors per spike findings', () => {
 assert.deepEqual(assistant([],undefined,{stop_reason:'end_turn'}),[{kind:'turn_end'}]);
 for(const subtype of ['error','api_error','other']) assert.deepEqual(normalizeClaudeLine({type:'system',subtype,message:'WATCH_MARKER_error'},createClaudeState()),[]);
});
for (const stop_reason of ['tool_use','end_turn']) {
 test(`SubagentHandback ends the turn once with stop_reason ${stop_reason}`, () => {
  assert.deepEqual(normalizeClaudeLine({type:'assistant',timestamp:'raw',message:{stop_reason,
   content:[{type:'tool_use',id:'handback',name:'SubagentHandback',input:{}}]}},createClaudeState()),
   [{kind:'tool',tool:'SubagentHandback',ts:'raw'},{kind:'turn_end',ts:'raw'}]);
 });
}
test('repeated SubagentHandback blocks end the message only once', () => {
 assert.deepEqual(assistant([
  {type:'tool_use',id:'first',name:'SubagentHandback',input:{}},
  {type:'tool_use',id:'second',name:'SubagentHandback',input:{}},
 ],undefined,{stop_reason:'end_turn'}),[
  {kind:'tool',tool:'SubagentHandback'},{kind:'turn_end'},
  {kind:'tool',tool:'SubagentHandback'},
 ]);
});
for (const stop_reason of ['tool_use','end_turn']) {
 test(`SubagentHandback message replaces the tool event with agent text (${stop_reason})`, () => {
  assert.deepEqual(normalizeClaudeLine({type:'assistant',timestamp:'raw',message:{stop_reason,
   content:[{type:'tool_use',id:'handback',name:'SubagentHandback',input:{message:'review complete\nnext step'}}]}},createClaudeState()),
   [{kind:'agent',text:'review complete\nnext step',ts:'raw'},{kind:'turn_end',ts:'raw'}]);
 });
}
test('SubagentHandback missing, empty and non-string messages keep the tool event', () => {
 for (const input of [{},{message:''},{message:null},{message:42},{message:{}},{message:[]}]) {
  assert.deepEqual(tool('SubagentHandback',input),[{kind:'tool',tool:'SubagentHandback'},{kind:'turn_end'}]);
 }
 assert.deepEqual(tool('SubagentHandback',{message:' \n'}),[{kind:'agent',text:' \n'},{kind:'turn_end'}]);
});
test('repeated SubagentHandback messages are all emitted with only one turn end', () => {
 assert.deepEqual(assistant([
  {type:'tool_use',id:'first',name:'SubagentHandback',input:{message:'first report'}},
  {type:'tool_use',id:'second',name:'SubagentHandback',input:{message:'second report'}},
  {type:'tool_use',id:'empty',name:'SubagentHandback',input:{message:''}},
 ],undefined,{stop_reason:'end_turn'}),[
  {kind:'agent',text:'first report'},{kind:'turn_end'},
  {kind:'agent',text:'second report'},{kind:'tool',tool:'SubagentHandback'},
 ]);
});
test('SubagentHandback results stay silent unless they fail', () => {
 const state=createClaudeState();
 assistant([{type:'tool_use',id:'handback',name:'SubagentHandback',input:{}}],state);
 const result={type:'tool_result',tool_use_id:'handback',content:'private output'};
 assert.deepEqual(user([result],state),[]);
 assert.deepEqual(user([{...result,is_error:true}],state),[{kind:'tool_failed',tool:'SubagentHandback'}]);
});
test('housekeeping types produce nothing', () => {
 for(const type of ['last-prompt','mode','permission-mode','session-owner','attachment','file-history-snapshot','cost-state','summary','queue-operation','atis-latch','custom-title','agent-name','relocated','environment','api-request-shape','api-request']) assert.deepEqual(normalizeClaudeLine({type,message:{role:'assistant',content:'WATCH_MARKER_private'}},createClaudeState()),[]);
});
test('api-request-blob lines are dropped even though they carry message.role', () => {
 const rows=fixture('claude-bridge').filter(r=>r.type==='api-request-blob'); assert.equal(rows.length,2);
 assert.deepEqual(rows.map(r=>r.message.role),['user','system']); for(const row of rows) assert.deepEqual(normalizeClaudeLine(row,createClaudeState()),[]);
});
test('agent meta parsing tolerates bad input', () => {
 const meta=JSON.parse(fs.readFileSync(new URL('./fixtures/watch/claude-subagent.meta.json',import.meta.url),'utf8'));
 assert.deepEqual(parseClaudeAgentMeta(meta),{agentType:'arc-routing-planner',description:'Native planner routing demo'});
 for(const input of ['not json',null,[],{},42]) assert.equal(parseClaudeAgentMeta(input),null);
});
test('all fixture markers stay private', () => {
 for(const name of ['claude-main','claude-bridge','claude-subagent']) {
 const state=createClaudeState(); for(const row of fixture(name)) assert.doesNotMatch(JSON.stringify([normalizeClaudeLine(row,state),parseClaudeHead(row)]),/WATCH_MARKER_\w+/);
 }
});
test('bad input never throws and timestamps remain raw', () => {
 for(const input of [null,undefined,'bad',[],{}, {type:'assistant',message:null}]) { assert.deepEqual(normalizeClaudeLine(input,createClaudeState()),[]); assert.equal(parseClaudeHead(input),null); }
 assert.deepEqual(normalizeClaudeLine({type:'user',timestamp:'raw',message:{content:'a\nb'}},createClaudeState()),[{ts:'raw',kind:'user',text:'a\nb'}]);
});


test('R1 M4 bash input and output blocks never expose markers', () => {
 for(const tag of ['bash-input','bash-stdout','bash-stderr']) {
  assert.deepEqual(user(`before<${tag}>WATCH_MARKER_output</${tag.toUpperCase()}>after`),[{kind:'user',text:'beforeafter'}]);
  assert.deepEqual(user(`before<${tag.toUpperCase()}>WATCH_MARKER_output`),[{kind:'user',text:'before'}]);
  assert.deepEqual(user(`<${tag}>WATCH_MARKER_output</${tag}>`),[]);
 }
});


test('AC-W29 compact summary becomes a notice without its private body', () => {
  for (const content of ['private\nsummary', [{type:'text',text:'private\nsummary'}]]) {
    assert.deepEqual(user(content, undefined, {isCompactSummary:true,isVisibleInTranscriptOnly:true}),
      [{kind:'notice',text:'compact summary (15 chars)'}]);
  }
});

test('Write waits for its result to classify creation or update without result text', () => {
  const counts = [{added:1,removed:0}];
  for (const [result,kind,paths] of [
    [{type:'create',filePath:'/new'},'file_create',['/new']],
    [{type:'update',filePath:'/existing'},'file_change',['/existing']],
    [{type:'create'},'file_create',['/input']],
    [{},'file_change',['/input']],
  ]) {
    const state = {modelSeen:false,tools:new Map()};
    assert.deepEqual(assistant([{type:'tool_use',id:'write',name:'Write',input:{file_path:'/input',content:'private'}}],state), []);
    const blocks = [{type:'tool_result',tool_use_id:'write',content:'private output'}];
    assert.deepEqual(user(blocks,state,{toolUseResult:result}), [{kind,paths,...(kind === 'file_create' ? {counts} : {})}]);
    assert.deepEqual(user(blocks,state,{toolUseResult:result}), []);
  }
});
test('failed Write emits only tool_failed and consumes its pending path', () => {
  const state = createClaudeState();
  assistant([{type:'tool_use',id:'write',name:'Write',input:{file_path:'/input'}}],state);
  const block = {type:'tool_result',tool_use_id:'write',is_error:true,content:'private output'};
  assert.deepEqual(user([block],state,{toolUseResult:{type:'create',filePath:'/new'}}), [{kind:'tool_failed',tool:'Write'}]);
  assert.deepEqual(user([{...block,is_error:false}],state,{toolUseResult:{type:'create'}}), []);
});
test('pending Write paths are bounded without changing the tool-name cache', () => {
  const state = createClaudeState();
  for (let i=0;i<600;i++) assistant([{type:'tool_use',id:`w${i}`,name:'Write',input:{file_path:`/p${i}`}}],state);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'w0'}],state,{toolUseResult:{type:'create'}}), []);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'w599'}],state,{toolUseResult:{type:'create'}}), [{kind:'file_create',paths:['/p599']}]);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'w599',is_error:true}],state), [{kind:'tool_failed',tool:'Write'}]);
});

test('literal rm emits DELETE only after a successful matching result', () => {
  for (const command of ['rm /a', '/bin/rm -f -- /a', 'rm --force /a', "rm '/a b' \"/c d\"", 'cd /repo && rm -rf old']) {
    const state=createClaudeState();
    assert.deepEqual(assistant([{type:'tool_use',id:'rm',name:'Bash',input:{command}}],state), [{kind:'command',text:command}]);
    const paths = command.includes('cd ') ? ['/repo/old'] : command.includes('/a b') ? ['/a b','/c d'] : ['/a'];
    const block={type:'tool_result',tool_use_id:'rm',is_error:false,content:'WATCH_MARKER_output'};
    assert.deepEqual(user([block],state,{toolUseResult:{stdout:'WATCH_MARKER_stdout',interrupted:false}}), [{kind:'file_delete',paths}]);
    assert.deepEqual(user([block],state), []);
  }
});
test('rm resolves literal relative paths using the command cwd', () => {
  const state=createClaudeState();
  normalizeClaudeLine({type:'assistant',cwd:'/repo/sub',message:{content:[{type:'tool_use',id:'rm',name:'Bash',input:{command:'rm ../old ./gone'}}]}},state);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'rm'}],state), [{kind:'file_delete',paths:['/repo/old','/repo/sub/gone']}]);
});
test('failed, interrupted and background rm never emit DELETE', () => {
  for (const mode of ['failed','interrupted','background','auto-background']) {
    const state=createClaudeState();
    assistant([{type:'tool_use',id:'rm',name:'Bash',input:{command:'rm /a',run_in_background:mode==='background'}}],state);
    const block={type:'tool_result',tool_use_id:'rm',is_error:mode==='failed'};
    const out=user([block],state,{toolUseResult:{interrupted:mode==='interrupted',backgroundTaskId:mode==='auto-background' ? 'task' : undefined}});
    assert.deepEqual(out,mode==='failed' ? [{kind:'tool_failed',tool:'Bash'}] : []);
    assert.deepEqual(user([{...block,is_error:false}],state), []);
  }
});
test('ambiguous shell commands remain CMD without inferred deletions', () => {
  for (const command of ['echo rm /a', 'rm $FILE', 'rm "${FILE}"', 'rm *.md', 'rm ~/a', 'rm a; echo done', 'rm a && echo done', 'rm a || true', 'rm a | cat', 'rm > /a', 'rm $(pwd)/a', 'rm `pwd`/a', 'rm -i /a', 'rm --help', 'rm --unknown /a', 'rm', 'cd /repo; rm old', 'rm /a\nrm /b']) {
    const state=createClaudeState();
    assert.deepEqual(assistant([{type:'tool_use',id:'rm',name:'Bash',input:{command}}],state), [{kind:'command',text:command}]);
    assert.deepEqual(user([{type:'tool_result',tool_use_id:'rm'}],state), [] ,command);
  }
});
test('pending deletion cache is bounded and all paths are retained', () => {
  const state=createClaudeState();
  for(let i=0;i<600;i++) assistant([{type:'tool_use',id:`r${i}`,name:'Bash',input:{command:`rm /p${i}`}}],state);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'r0'}],state), []);
  assert.deepEqual(user([{type:'tool_result',tool_use_id:'r599'}],state), [{kind:'file_delete',paths:['/p599']}]);
  assistant([{type:'tool_use',id:'many',name:'Bash',input:{command:'rm ' + Array.from({length:25},(_,i)=>`/p${i}`).join(' ')}}],state);
  assert.equal(user([{type:'tool_result',tool_use_id:'many'}],state)[0].paths.length,25);
});


test('literal rm preserves quoted and escaped filenames and honors --', () => {
  for (const [command,paths] of [
    ["rm -- '-old'",['-old']],
    ["rm /한글\u00a0파일",['/한글\u00a0파일']],
    [String.raw`rm /a\ b`,['/a b']],
    ["rm '/a*' '/$FILE'",['/a*','/$FILE']],
    [String.raw`rm "/a\$b"`,['/a$b']],
    [String.raw`rm "/a\qb"`,[String.raw`/a\qb`]],
    ["cd -- '/repo with spaces' && rm 'old file'",['/repo with spaces/old file']],
  ]) {
    const state=createClaudeState();
    assistant([{type:'tool_use',id:'rm',name:'Bash',input:{command}}],state);
    assert.deepEqual(user([{type:'tool_result',tool_use_id:'rm'}],state), [{kind:'file_delete',paths}], command);
  }
});
test('unmatched results and incomplete shell syntax cannot report deletions', () => {
  for (const command of ["rm 'unterminated", 'rm "unterminated', 'rm /a &&', '&& rm /a', 'rm /a # comment', 'cd /repo && rm /a && rm /b', 'cd - && rm /a', 'rm /a\\']) {
    const state=createClaudeState();
    assistant([{type:'tool_use',id:'rm',name:'Bash',input:{command}}],state);
    assert.deepEqual(user([{type:'tool_result',tool_use_id:'other'}],state), []);
    assert.deepEqual(user([{type:'tool_result',tool_use_id:'rm'}],state), [], command);
  }
});

test('Claude Edit and Write retain all 25 reported file events', () => {
  const paths=Array.from({length:25},(_,i)=>`/p${i}`);
  const state=createClaudeState();
  for (const name of ['Edit','MultiEdit','NotebookEdit']) {
    assert.deepEqual(assistant(paths.map((file_path,i)=>({type:'tool_use',id:`e${i}`,name,input:{file_path}})),state),[]);
    const events=user(paths.map((_,i)=>({type:'tool_result',tool_use_id:`e${i}`})),state);
    assert.deepEqual(events.map(e=>e.paths),paths.map(p=>[p]));
  }
  assert.deepEqual(assistant(paths.map((file_path,i)=>({type:'tool_use',id:`w${i}`,name:'Write',input:{file_path}})),state),[]);
  const events=user(paths.map((_,i)=>({type:'tool_result',tool_use_id:`w${i}`})),state,{toolUseResult:{type:'create'}});
  assert.deepEqual(events.map(e=>e.paths),paths.map(p=>[p]));
});

// One tool_use followed by its result, as Claude logs them.
const change = (name,input,{result,text='ok',is_error}={}) => {
  const state = createClaudeState();
  assert.deepEqual(assistant([{type:'tool_use',id:'x',name,input:{file_path:'/a',...input}}],state),[]);
  return user([{type:'tool_result',tool_use_id:'x',content:text,...(is_error ? {is_error} : {})}],state,
    result === undefined ? {} : {toolUseResult:result});
};
const edited = counts => [{kind:'file_change',paths:['/a'],...(counts ? {counts:[{added:counts[0],removed:counts[1]}]} : {})}];
const created = added => [{kind:'file_create',paths:['/a'],...(added ? {counts:[{added,removed:0}]} : {})}];

test('Edit is reported by its successful result and a failed edit only fails', () => {
  for (const name of ['Edit','MultiEdit','NotebookEdit']) {
    assert.deepEqual(change(name,{}),edited());
    assert.deepEqual(change(name,{},{is_error:true}),[{kind:'tool_failed',tool:name}]);
  }
  assert.deepEqual(change('NotebookEdit',{file_path:undefined,notebook_path:'/n',new_source:'a\nb'}),
    [{kind:'file_change',paths:['/n']}]);
});
test('Edit counts come from every hunk of the structured patch', () => {
  const structuredPatch = [{lines:[' keep','-old','+new','+more']},{lines:['--- text','\\ No newline at end of file','+++ text']}];
  assert.deepEqual(change('Edit',{old_string:'x',new_string:'y',replace_all:true},{result:{filePath:'/a',structuredPatch}}),edited([3,2]));
  assert.deepEqual(change('Write',{content:'x'},{result:{type:'update',filePath:'/a',structuredPatch}}),edited([3,2]));
});
test('Edit counts without a patch compare the replaced lines', () => {
  for (const [old_string,new_string,want] of [
    ['before','after',[1,1]],
    ['a\nb\nc','a\nB\nc',[1,1]],
    ['a\nc','a\nb\nc',[1,0]],
    ['a\nb\nc','a\nc',[0,1]],
    ['a\nb\n','',[0,2]],
    ['','a\nb',[2,0]],
    ['a\nb\nc\nd','b\nx\nd\ne',[2,2]],
    ['same','same',undefined],
    // Without the file it is unclear whether these keep part of a line.
    ['word','',undefined],
    ['a\nb\n','a\nc',undefined],
  ]) assert.deepEqual(change('Edit',{old_string,new_string}),edited(want),JSON.stringify([old_string,new_string]));
  assert.deepEqual(change('Edit',{old_string:'a',new_string:'b',replace_all:false}),edited([1,1]));
});
test('MultiEdit without a patch counts only a single edit', () => {
  const edit = {old_string:'a',new_string:'b'}, structuredPatch = [{lines:['-a c','+b d']}];
  assert.deepEqual(change('MultiEdit',{edits:[edit]}),edited([1,1]));
  // Both edits may touch the same line, so their sum would be a guess.
  const edits = [edit,{old_string:'c',new_string:'d'}];
  assert.deepEqual(change('MultiEdit',{edits}),edited());
  assert.deepEqual(change('MultiEdit',{edits},{result:{filePath:'/a',structuredPatch}}),edited([1,1]));
  for (const bad of [[],[null],[{old_string:'e'}],[{...edit,replace_all:true}],'x']) {
    assert.deepEqual(change('MultiEdit',{edits:bad}),edited(),JSON.stringify(bad));
  }
});
test('created files count content lines with or without toolUseResult', () => {
  const text = 'File created successfully at: /a';
  for (const [content,added] of [['a\nb\n',2],['a\nb',2],['a\n\n',2],['a',1],['',0]]) {
    assert.deepEqual(change('Write',{content},{result:{type:'create',filePath:'/a',content,structuredPatch:[]}}),created(added));
    assert.deepEqual(change('Write',{content},{text}),created(added));
    assert.deepEqual(change('Write',{content},{text:[{type:'text',text}]}),created(added));
  }
  assert.deepEqual(change('Write',{content:'a'},{result:{type:'create',content:'a\nuser line'}}),created(2));
});
test('changes with no usable line data carry no counts', () => {
  for (const [name,input,options] of [
    ['Edit',{old_string:'a',new_string:'b',replace_all:true}],
    ['Edit',{old_string:1,new_string:null}],
    ['NotebookEdit',{new_source:'a\nb',old_string:'a',new_string:'b'},{result:{structuredPatch:[{lines:['+a']}]}}],
    ['Write',{content:'a\nb'},{text:'The file /a has been updated successfully.'}],
    ['Write',{content:'a\nb'},{result:{type:'update',structuredPatch:[],originalFile:null}}],
    ['Write',{content:'a\nb'},{text:'unrecognized'}],
    ...[null,'x',[null],[{}],[{lines:'+a'}],[{lines:[1]}]].map(structuredPatch=>['Write',{content:'a'},{result:{type:'update',structuredPatch}}]),
  ]) assert.deepEqual(change(name,input,options),edited(),JSON.stringify([name,input,options]));
  assert.deepEqual(change('Write',{content:7},{result:{type:'create'}}),created());
});
test('a result line shared by several edits keeps each file its own counts', () => {
  const state = createClaudeState();
  assistant([{type:'tool_use',id:'1',name:'Edit',input:{file_path:'/1',old_string:'a',new_string:'b'}},
    {type:'tool_use',id:'2',name:'Edit',input:{file_path:'/2',old_string:'a\n',new_string:''}}],state);
  assert.deepEqual(user(['1','2'].map(tool_use_id=>({type:'tool_result',tool_use_id})),state,
    {toolUseResult:{structuredPatch:[{lines:['+x','+y','+z']}]}}),[
    {kind:'file_change',paths:['/1'],counts:[{added:1,removed:1}]},
    {kind:'file_change',paths:['/2'],counts:[{added:0,removed:1}]},
  ]);
});
test('very large differing edits stay bounded and large similar edits stay exact', () => {
  const lines = tag => Array.from({length:50000},(_,i)=>tag+i);
  assert.deepEqual(change('Edit',{old_string:lines('a').join('\n'),new_string:lines('b').join('\n')}),edited());
  const next = lines('a');next[10]='x';next[40000]='y';
  assert.deepEqual(change('Edit',{old_string:lines('a').join('\n'),new_string:next.join('\n')}),edited([2,2]));
});

const batch = steps => ({platform:'claude',cwd:'/w',workflow:'example',steps});
const STEPS = [
  {tool:'arc_record',input:{requestId:'register-t1',expectedRevision:4,evidence:{note:'private'}}},
  {tool:'arc_prepare',input:{requestId:'assign-t1',operation:'assign-agent',taskId:'T1',arguments:{secret:'private'}}},
  {tool:'arc_prepare_dispatch',input:{role:'arc_implementer',taskId:'T2',brief:'private'}},
];
test('S13 arc_batch shows its step names and the first task', () => {
  const text = 'arc_batch record → prepare assign-agent → prepare_dispatch · T1';
  assert.equal(claude.arcMcpCallText('arc_batch',batch(STEPS)),text);
  assert.deepEqual(tool('mcp__arc__arc_batch',batch(STEPS)),[{kind:'tool',tool:'arc',text:text.slice('arc_'.length)}]);
  assert.equal(claude.arcMcpCallText('arc_batch',batch([{tool:'arc_observe',input:{event:'completed',dispatchId:'D1'}},
    {tool:'arc_handoff_record_write',slug:'demo',input:{content:'private'}}])),'arc_batch observe completed → handoff_record_write');
});
test('S13 arc_batch omits invalid values and keeps the 200 code point limit', () => {
  for (const steps of [undefined,'x',[null,{},{tool:7},{tool:'Bash'},{tool:'arc_bad name'}]])
    assert.equal(claude.arcMcpCallText('arc_batch',batch(steps)),'arc_batch');
  assert.equal(claude.arcMcpCallText('arc_batch',batch([{tool:'arc_prepare',input:{operation:'a b',taskId:'T 1'}}])),'arc_batch prepare');
  const long = claude.arcMcpCallText('arc_batch',batch(Array(10).fill({tool:'arc_prepare',input:{operation:'x'.repeat(64)}})));
  assert.equal([...long].length,200);
  assert.ok(long.endsWith('…'));
});
