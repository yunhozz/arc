import test from 'node:test';import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import pins from './fixtures/rule-pins.json' with { type: 'json' };
const api=await import('../../lib/installer/global-config.mjs').catch(()=>({}));
const body='ARC rules\n';
test('managed global block preserves outside bytes including CRLF and is idempotent',()=>{assert.equal(typeof api.renderManagedBlock,'function');const original=Buffer.from('user prefix\r\n\r\n<!-- arc:begin -->\nold\n<!-- arc:end -->\nuser suffix\r\n');const rendered=api.renderManagedBlock(original,body);assert.ok(rendered.content.subarray(0,15).equals(Buffer.from('user prefix\r\n\r\n')));assert.ok(rendered.content.toString().startsWith('user prefix\r\n\r\nuser suffix\r\n'));assert.ok(rendered.content.toString().endsWith('<!-- arc:end -->\r\n'));assert.deepEqual(api.renderManagedBlock(rendered.content,body).content,rendered.content);});
for(const text of ['<!-- arc:begin -->','<!-- arc:end -->\n<!-- arc:begin -->','<!-- arc : begin -->','<!-- old:begin -->x<!-- old:end -->','<!-- arc:begin -->a<!-- arc:begin -->b<!-- arc:end -->'])test(`reject malformed markers ${JSON.stringify(text)}`,()=>assert.throws(()=>api.renderManagedBlock(Buffer.from(text),body),{code:'ARC_GLOBAL_CONFIGURATION'}));
test('invalid UTF-8 global content is rejected',()=>{assert.throws(()=>api.renderManagedBlock(Buffer.from([255]),body),{code:'ARC_GLOBAL_CONFIGURATION'});assert.throws(()=>api.renderWaitSettings(Buffer.from([255])),{code:'ARC_GLOBAL_CONFIGURATION'});});
test('Codex wait settings preserve unrelated TOML and line endings',()=>{const original=Buffer.from('# user\r\n[features.multi_agent_v2]\r\nmin_wait_timeout_ms = 1 # note\r\nkeep = "x"\r\n[other]\r\nvalue = true\r\n');const result=api.renderWaitSettings(original);assert.match(result.content.toString(),/min_wait_timeout_ms = 120000 # note\r\n/);assert.match(result.content.toString(),/default_wait_timeout_ms = 300000\r\n/);assert.ok(result.content.toString().endsWith('[other]\r\nvalue = true\r\n'));assert.deepEqual(api.renderWaitSettings(result.content).content,result.content);});
test('missing config can be generated while semantic non-table edits are skipped',()=>{assert.match(api.renderWaitSettings(null).content.toString(),/\[features.multi_agent_v2\]/);for(const text of ['features = false\n','[features]\nmulti_agent_v2 = true\n','[features]\nmulti_agent_v2 = {min_wait_timeout_ms=1}\n']){const original=Buffer.from(text);const result=api.renderWaitSettings(original);assert.equal(result.content,null);assert.match(result.action,/manually/);}assert.throws(()=>api.renderWaitSettings(Buffer.from('x = [')),{code:'ARC_GLOBAL_CONFIGURATION'});});
test('wait settings support an existing table header without a final newline',()=>{const result=api.renderWaitSettings(Buffer.from('[features.multi_agent_v2]'));assert.ok(Buffer.isBuffer(result.content));assert.match(result.content.toString(),/^\[features.multi_agent_v2\]\nmin_wait_timeout_ms = 120000\ndefault_wait_timeout_ms = 300000\n$/);});
for(const [home,skill] of [['/Users/u/.codex','~/.codex/skills/arc/SKILL.md'],['/Users/u/.claude','~/.claude/skills/arc/SKILL.md']])test(`global block routes design/spec/plan requests to ARC and bans CEO drafting for ${home}`,()=>{const text=api.agentsBlockBody(home,'/Users/u');assert.ok(text.includes('`'+skill+'`'));assert.match(text,/design, spec, plan, and brainstorming requests/);assert.doesNotMatch(text,/\(not standalone document writing\)/);assert.match(text,/Orchestrator reviews and directly revises the same spec or plan/i);assert.doesNotMatch(text,/through its own Skill tool|if one auto-triggers/);assert.ok(text.includes('keep following it in relevant follow-up turns of the same chat without re-reading it unless it changed'));assert.ok(text.includes('ARC subagents (depth 2) follow their role profile and brief instead and DO NOT load `SKILL.md`.'));assert.match(text,/Orchestrator owns coordination and acceptance/);assert.match(text,/except under the ARC Orchestrator direct path for small, low-risk tasks/);});
test('installer update path replaces an old managed block with the new body',()=>{const body=api.agentsBlockBody('/Users/u/.claude','/Users/u');const old=Buffer.from('mine\n\n<!-- arc:begin -->\n## Agent Role Coordination\n\n- old (not standalone document writing)\n<!-- arc:end -->\n');const r=api.renderManagedBlock(old,body);const t=r.content.toString();assert.equal(r.action,'update managed ARC block at the end');assert.ok(t.startsWith('mine\n\n<!-- arc:begin -->'));assert.ok(t.includes('Orchestrator reviews and directly revises the same spec or plan'));assert.ok(!t.includes('- old'));assert.equal(t.split('<!-- arc:begin -->').length,2);});
for(const [original,want]of [['\ufeffbefore\r\n<!-- arc:begin -->\r\nrules\r\n<!-- arc:end -->\r\nafter\r\n','\ufeffbefore\r\n\r\nafter\r\n'],['\ufeffbefore\n<!-- arc:begin -->\nx\n<!-- arc:end -->\nafter\n','\ufeffbefore\n\nafter\n'],['<!-- arc:begin -->\nx\n<!-- arc:end -->',''],['mine\n','mine\n']])test('remove managed block preserves exact outside bytes '+JSON.stringify(want),()=>{assert.equal(typeof api.removeManagedBlock,'function');assert.deepEqual(api.removeManagedBlock(Buffer.from(original)).content,Buffer.from(want));});
for(const text of ['<!-- arc:begin -->','<!-- arc:end --><!-- arc:begin -->','<!-- arc:begin --><!-- arc:end --><!-- arc:begin --><!-- arc:end -->','<!-- arc : begin -->'])test('remove refuses malformed markers '+text,()=>{assert.equal(typeof api.removeManagedBlock,'function');assert.throws(()=>api.removeManagedBlock(Buffer.from(text)),{code:'ARC_GLOBAL_CONFIGURATION'});});

test('install and remove cycles do not accumulate terminal newlines',()=>{let content=Buffer.alloc(0);const first=api.renderManagedBlock(content,body).content;for(let cycle=0;cycle<3;cycle++){content=api.renderManagedBlock(content,body).content;assert.deepEqual(content,first);content=api.removeManagedBlock(content).content;assert.deepEqual(content,Buffer.alloc(0));}});
for(const [suffix,want]of [['\n',''],['\r\n',''],['\n\n','\n'],['\r\n\r\n','\r\n'],['\r\n\n','\n'],['\n\r\n','\r\n']])test('remove terminal block consumes only its first ending '+JSON.stringify(suffix),()=>{const prefix='\ufeff \n\n';assert.deepEqual(api.removeManagedBlock(Buffer.from(prefix+'<!-- arc:begin -->\nx\n<!-- arc:end -->'+suffix)).content,Buffer.from(prefix+want));});
for(const suffix of ['\nuser suffix\n','\r\n\r\nafter\r\n','\n ','\r','\n\r','\n\0'])test('remove block preserves nonterminal suffix bytes '+JSON.stringify(suffix),()=>{assert.deepEqual(api.removeManagedBlock(Buffer.from('before\n<!-- arc:begin -->\nx\n<!-- arc:end -->'+suffix)).content,Buffer.from('before\n'+suffix));});

test('generated global policy survives install update/remove while preserving user text and language',()=>{
 const body=api.agentsBlockBody('/Users/u/custom arc','/Users/u','ko');
 assert.doesNotMatch(body,/\[ARC role policy:|\[git\.|\[review\./);
 assert.match(body,/load and follow/);
 assert.match(body,/Use Korean by default/);
 const original=Buffer.from('user instructions\r\n');
 const installed=api.renderManagedBlock(original,body).content;
 assert.deepEqual(api.renderManagedBlock(installed,body).content,installed);
 assert.deepEqual(api.removeManagedBlock(installed).content,Buffer.from('user instructions\r\n\r\n'));
 assert.match(body,/`~\/custom arc\/skills\/arc\/SKILL.md`/);
});

for(const platform of ['codex','claude'])test(`global bootstrap defers ${platform} policy to its installed skill`,()=>{
 const text=api.agentsBlockBody('/Users/u/custom arc','/Users/u','ko',platform);
 assert.doesNotMatch(text,/\[platform\.|Generated from lib\/policy/);
 assert.ok(text.includes('`~/custom arc/skills/arc/SKILL.md`'));
});

const platforms = ['claude', 'codex', 'gemini', 'grok'];
const instructionFiles = ['gemini/GEMINI.md', 'gemini/instructions.md', 'grok/AGENTS.md', 'grok/instructions.md'];
const read = (name) => readFileSync(new URL(`../../${name}`, import.meta.url), 'utf8');

function pinText(id) {
  const pin = pins.rules.find((entry) => entry.id === id);
  assert.ok(pin, id);
  return pin.text;
}

test('global task boundary follows the skill-read rule and matches platform copies', () => {
  const expected = `without re-reading it unless it changed. ${pinText('RP-916')}`;
  for (const platform of platforms) {
    const body = api.agentsBlockBody(`/Users/u/.${platform}`, '/Users/u', 'en', platform);
    assert.ok(body.split('\n').some((line) => line.startsWith('- For requests requiring ') &&
      line.includes(expected)), platform);
    for (const name of instructionFiles.filter((file) => file.startsWith(`${platform}/`))) {
      const generated = name.endsWith('/instructions.md')
        ? body
        : api.renderManagedBlock(Buffer.alloc(0), body).content.toString();
      assert.equal(read(name), generated, name);
    }
  }
});

test('global block uses S-NEW', () => {
  for (const platform of platforms) {
    const body = api.agentsBlockBody(`/Users/u/.${platform}`, '/Users/u', 'en', platform);
    const rendered = api.renderManagedBlock(Buffer.alloc(0), body).content.toString();
    assert.ok(rendered.includes(`${pinText('RP-835')} Orchestrator reviews and directly revises`), platform);
  }
});

test('platform instruction files share S-NEW', () => {
  for (const name of instructionFiles) {
    const text = read(name);
    assert.equal(text.split(pinText('RP-835')).length - 1, 1, name);
    assert.doesNotMatch(text, /authored only by the Planner; route drafting skills to the Planner/, name);
  }
});

test('no instruction surface names Planner as design or spec author', () => {
  const referenceDirectories = [...platforms, 'shared'].map((platform) => `${platform}/skill/references`);
  const references = referenceDirectories.flatMap((directory) =>
    readdirSync(new URL(`../../${directory}`, import.meta.url))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${directory}/${name}`));
  const skills = platforms.map((platform) => `${platform}/skill/SKILL.md`);
  for (const name of [...skills, ...references, ...instructionFiles, 'README.md']) {
    assert.doesNotMatch(read(name),
      /design Planner|spec Planner|Only Planner authors design|Planner owns design|authored only by the Planner/,
      name);
  }
});

test('POSIX root user home keeps the absolute skill guide path', {skip: process.platform === 'win32'}, () => {
  const text = api.agentsBlockBody('/.codex', '/');
  assert.ok(text.includes('load and follow `/.codex/skills/arc/SKILL.md`'));
  assert.doesNotMatch(text, /Resolve `~`/);
});
