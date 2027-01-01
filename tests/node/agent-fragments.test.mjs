import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readAgentTemplate } from './fixtures/agent-source.mjs';
import pins from './fixtures/rule-pins.json' with { type: 'json' };

const root = new URL('../../', import.meta.url);
const read = (path) => readFile(new URL(path, root));
const pinText = (id) => {
  const rule = pins.rules.find((r) => r.id === id);
  assert.ok(rule, id);
  return rule.text;
};
const fragmentText = (registry, id) => registry.fragments.find((f) => f.id === id).text;
function installedTemplate(sourcePath) {
  const [platform, , sourceName] = sourcePath.split('/');
  const name = platform === 'codex' ? sourceName.replace(/\.md$/, '.toml') : sourceName;
  return {path: `${platform}/agents/${name}`, bytes: readAgentTemplate(platform, name)};
}

test('reviewer review steps add evidence, zero-finding, severity, security and silent-failure bullets after the findings bullet', async () => {
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const lines = fragmentText(registry, 'reviewer.review-steps').split('\n');
  const indexes = ['RP-811', 'RP-812', 'RP-813', 'RP-814', 'RP-815']
    .map((id) => lines.findIndex((line) => line === `- ${pinText(id)}`));
  assert.ok(indexes[0] > 0, 'RP-811 bullet missing');
  assert.ok(lines[indexes[0] - 1].startsWith('- Return actionable findings'));
  assert.deepEqual(indexes, indexes.map((_, i) => indexes[0] + i));
});

test('reviewer review steps carry no verdict wording or retired zero-findings sentence', async () => {
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const text = fragmentText(registry, 'reviewer.review-steps');
  assert.doesNotMatch(text, /\b(?:approve[sd]?|warn(?:s|ing)?|block(?:s|ed|ing)?|verdict)\b/i);
  assert.ok(!text.includes('State when no substantive findings exist'));
});

test('expands all approved profile templates to their independently recorded original bytes', async () => {
  let renderer;
  try { renderer = await import('../../lib/prompts/render.mjs'); } catch (error) {
    assert.fail(`fragment renderer must be available: ${error.message}`);
  }
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const fragments = new Map(registry.fragments.map(({id, text}) => [id, text]));
  assert.equal(registry.fragments.length, 29);
  assert.equal(registry.targets.length, 24);
  assert.deepEqual(registry.targets.map((target) => target.fragments.length), [9, 12, 15, 11, 13, 12, 9, 12, 15, 11, 13, 12, 8, 11, 14, 10, 12, 11, 8, 11, 14, 10, 12, 11]);
  for (const target of registry.targets) {
    const installed = installedTemplate(target.path);
    const before = Buffer.from(installed.bytes);
    const expanded = renderer.renderAgentProfile(installed.path, installed.bytes, registry).toString();
    assert.deepEqual(installed.bytes, before);
    assert.ok(!expanded.includes('{{ARC_AGENT_FRAGMENT:'), target.path);
    let end = 0;
    for (const id of target.fragments) {
      const text = fragments.get(id);
      const start = expanded.indexOf(text);
      assert.ok(start >= end, `${target.path}: missing or out-of-order fragment ${id}`);
      assert.equal(expanded.indexOf(text, start + text.length), -1, `${target.path}: duplicate fragment ${id}`);
      end = start + text.length;
    }
  }
});

test('the pair fragment reaches only the roles that can join a pair', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const id = 'common.pair-collaboration';
  assert.match(registry.fragments.find(fragment => fragment.id === id).text, /first call `pair_wait` with `waitMs: 0`/);
  const {text} = registry.fragments.find(fragment => fragment.id === id);
  assert.match(text, /follow the `next` value that `pair_send` returns: on `end_turn`, end your turn with the short text that the pair rules name; the assignment continues and Orchestrator wakes you if you have another turn\./);
  const messages = await readFile(new URL('shared/skill/references/pair-collaboration-common.md', root), 'utf8');
  for (const next of ['wait', 'end_turn', 'end']) assert.ok(messages.includes(`\`${next}\`:`), next);
  assert.match(messages, /a role whose turn ended on `end_turn` is not woken for a report/);
  const targets = registry.targets.filter(target => target.fragments.includes(id)).map(target => target.path).sort();
  const roles = ['architect', 'implementer', 'planner', 'reviewer', 'scouter', 'tester'];
  assert.deepEqual(targets, ['claude', 'codex'].flatMap(platform => roles.map(role => `${platform}/agents/arc-${role}.md`)));
});

test('drafting roles and the Scouter know their question pair', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const policy = await readFile(new URL('lib/policy/role-policy.json', root), 'utf8');
  const text = id => registry.fragments.find(fragment => fragment.id === id).text;
  assert.match(text('drafting.exploration-budget'), /send that request to the Scouter as a pair `question` instead/);
  assert.match(text('scouter.research-brief'), /In an assigned question pair, answer the asking role/);
  for (const role of ['planner', 'architect']) {
    assert.match(text(`${role}.workflow-contract`), /Route shared questions[^.]* through Orchestrator\. Questions for a member of an assigned question pair go to that pair\. /, role);
  }
  assert.equal(policy.split('Exception: in an assigned question pair, send your questions').length - 1, 2);
});

test('a final Tester in a pair does not take the staged turn for a brief value', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const {text} = registry.fragments.find(fragment => fragment.id === 'tester.verification-steps');
  assert.ok(text.includes("report a missing value as a missing required input. In an assigned pair, a turn's `finalScope: staged` is not a brief value: it asks you to run that turn's `checkIds` on the staged files, whose content already passed. "));
});

test('a Reviewer in a pair reads the supplied diff and stays read-only', async () => {
  const registry = JSON.parse(await readFile(new URL('lib/prompts/agent-fragments.json', root), 'utf8'));
  const {text} = registry.fragments.find(fragment => fragment.id === 'reviewer.final-plan-findings');
  assert.match(text, /In an assigned pair, read the diff at the turn's `diffPath`/);
  assert.match(text, /Remain read-only/);
});

test('shared reporting rules except pair messages and Implementer profiles allow same-task spec and plan reading', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  assert.ok(fragmentText(registry, 'common.brief-boundary').includes('Your report ends this assignment; a pair message does not.'));
  assert.ok(fragmentText(registry, 'common.specialist-basics').includes('Report directly to Orchestrator at depth 2, except pair messages under an assigned pair.'));
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
    const {path, bytes} = installedTemplate(`${platform}/agents/arc-implementer.md`);
    const text = renderAgentProfile(path, bytes, registry).toString();
    assert.ok(text.includes("Read any section of the same task's approved spec or plan that the work needs, read-only, and report the sections read; request any other material from Orchestrator."), platform);
    assert.ok(!text.includes('Read only assigned plan/spec sections'), platform);
  }
});

test('rejects altered inventory and markers outside the authorized body', async () => {
  const { validateAgentRegistry, renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const changed = structuredClone(registry);
  changed.targets[0].fragments.reverse();
  assert.throws(() => validateAgentRegistry(changed));
  const duplicate = structuredClone(registry);
  duplicate.fragments.push(duplicate.fragments[0]);
  assert.throws(() => validateAgentRegistry(duplicate));
  const target = registry.targets[0];
  const bytes = await read(target.path);
  const text = bytes.toString();
  const marker = `{{ARC_AGENT_FRAGMENT:${target.fragments[0]}}}`;
  assert.throws(() => renderAgentProfile(target.path, Buffer.from(text.replace(marker, '')), registry));
  assert.throws(() => renderAgentProfile(target.path, Buffer.from(text.replace(marker, marker + marker)), registry));
  assert.throws(() => renderAgentProfile(target.path, Buffer.from(text.replace(marker, '{{ARC_AGENT_FRAGMENT:unknown}}')), registry));
  assert.throws(() => renderAgentProfile(target.path, Buffer.from(text.replace(marker, '{{ARC_AGENT_FRAGMENT:bad')), registry));
  assert.throws(() => renderAgentProfile(target.path, Buffer.from(text.replace('---\n', `---\n${marker}\n`)), registry));
});

test('rejects commit language policy markers in agent fragments', async () => {
  const { validateAgentRegistry } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  assert.doesNotThrow(() => validateAgentRegistry(registry));
  const changed = structuredClone(registry);
  changed.fragments[0].text += ' {{ARC_COMMIT_LANGUAGE_POLICY}}';
  assert.throws(() => validateAgentRegistry(changed), /Invalid fragment/);
});

test('preserves CRLF and does not mutate the registry across deterministic renders', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const before = structuredClone(registry);
  const target = registry.targets[0];
  const source = Buffer.from((await read(target.path)).toString().replaceAll('\n', '\r\n'));
  const first = renderAgentProfile(target.path, source, registry);
  assert.deepEqual(first, renderAgentProfile(target.path, source, registry));
  assert.deepEqual(registry, before);
  assert.equal(first.toString().replaceAll('\r\n', '').includes('\n'), false);
});

test('rejects Codex markers hidden in a multiline description instead of root instructions', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const { parseToml } = await import('../../lib/models/config.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const target = registry.targets.find(item => item.path === 'codex/agents/arc-implementer.md');
  const installed = installedTemplate(target.path);
  const markers = target.fragments.map(id => `{{ARC_AGENT_FRAGMENT:${id}}}`).join('\n');
  const source = installed.bytes.toString().replace(/\{\{ARC_AGENT_FRAGMENT:[^}]+\}\}/g, '');
  const fake = source.replace(/^description = .*$/m, `description = '''\ndeveloper_instructions = """\n${markers}\n"""\n'''`);
  assert.doesNotThrow(() => parseToml(fake));
  assert.throws(() => renderAgentProfile(installed.path, Buffer.from(fake), registry), /Invalid profile markers/);
});


test('rendered planner profiles require an approved spec and separate spec and plan approvals', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const targets = registry.targets.filter(({ path }) => path.endsWith('/agents/arc-planner.md'));
  assert.equal(targets.length, 4);
  const removed = ['Required written-spec approval precedes', 'obtains written-spec approval', 'After written-spec approval', 'one combined approval'];
  for (const { path } of targets) {
    const installed = installedTemplate(path);
    const rendered = renderAgentProfile(installed.path, installed.bytes, registry).toString();
    for (const phrase of removed) assert.ok(!rendered.includes(phrase), `${path} still has: ${phrase}`);
  }
});

test('rendered architect profiles omit obsolete design-question wording', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const targets = registry.targets.filter(({ path }) => path.endsWith('/agents/arc-architect.md'));
  assert.equal(targets.length, 4);
  for (const { path } of targets) {
    const installed = installedTemplate(path);
    const rendered = renderAgentProfile(installed.path, installed.bytes, registry).toString();
    assert.ok(!rendered.includes('and focused questions'), `${path} retains obsolete design questions wording`);
    assert.ok(!rendered.includes('without a separate spec approval'), `${path} retains obsolete spec approval wording`);
  }
});

test('tester steps preserve run rules, failure evidence and intermittent reporting order', async () => {
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const lines = fragmentText(registry, 'tester.verification-steps').split('\n');
  const step = (n) => lines.find((line) => line.startsWith(`${n}. `));
  const order = (line, ids) => {
    let end = 0;
    for (const id of ids) {
      const start = line.indexOf(pinText(id), end);
      assert.ok(start >= end, `${id} missing or out of order`);
      end = start + pinText(id).length;
    }
  };
  order(step(1), ['RP-839', 'RP-1014', 'RP-1015', 'RP-944', 'RP-1093', 'RP-945']);
  order(step(2), ['RP-540', 'RP-946', 'RP-949', 'RP-859', 'RP-947', 'RP-1002', 'RP-948']);
  order(step(3), ['RP-816', 'RP-817']);
  order(step(5), ['RP-488', 'RP-818', 'RP-819']);
});

test('implementer step 6 adds assigned-only build-error and unused-code rules after own-artifact cleanup', async () => {
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const step6 = fragmentText(registry, 'implementer.execution-steps').split('\n').find((line) => line.startsWith('6. '));
  let end = step6.indexOf('Clean up only artifacts you created.');
  assert.ok(end > 0, 'own-artifact cleanup sentence missing');
  for (const id of ['RP-820', 'RP-821', 'RP-822', 'RP-823']) {
    const start = step6.indexOf(pinText(id), end);
    assert.ok(start >= end, `${id} missing or out of order`);
    end = start + pinText(id).length;
  }
});

const plannerFragments = ['planner.task-shape', 'planner.commit-boundary', 'planner.final-plan-recheck'];
async function renderedSplitProfiles() {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  const rendered = {};
  for (const role of ['architect', 'planner', 'scouter']) {
    rendered[role] = [];
    for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
      const installed = installedTemplate(`${platform}/agents/arc-${role}.md`);
      rendered[role].push(renderAgentProfile(installed.path, installed.bytes, registry).toString());
    }
  }
  return { registry, ...rendered };
}

test('Architect profile carries design, start summary, spec and decision record rules', async () => {
  const { registry, architect } = await renderedSplitProfiles();
  for (const text of architect) {
    for (const pin of ['RP-824', 'RP-825', 'RP-826', 'RP-830']) assert.ok(text.includes(pinText(pin)), pin);
    assert.ok(text.includes(fragmentText(registry, 'architect.visual-question')));
    for (const id of plannerFragments) assert.ok(!text.includes(fragmentText(registry, id)), id);
  }
});

test('Planner profile carries plan rules only', async () => {
  const { registry, planner } = await renderedSplitProfiles();
  for (const text of planner) {
    for (const pin of ['RP-828', 'RP-829', 'RP-830', 'RP-1092']) assert.ok(text.includes(pinText(pin)), pin);
    for (const id of plannerFragments) assert.ok(text.includes(fragmentText(registry, id)), id);
    for (const pin of ['RP-824', 'RP-825', 'RP-826']) assert.ok(!text.includes(pinText(pin)), pin);
    assert.ok(!text.includes(fragmentText(registry, 'architect.visual-question')));
  }
});

test('scouter boundary names Architect and Planner owners', async () => {
  const { scouter } = await renderedSplitProfiles();
  for (const text of scouter) assert.ok(text.includes(pinText('RP-827')));
});

test('all four platform profiles include the UI materials and evidence instructions', async () => {
  const { renderAgentProfile } = await import('../../lib/prompts/render.mjs');
  const registry = JSON.parse(await read('lib/prompts/agent-fragments.json'));
  for (const [role, action, coverage] of [
    ['implementer', 'edit', 'apply them to every changed screen'],
    ['tester', 'check', 'check every changed screen with them'],
  ]) {
    const sentence = 'When the brief contains `## ARC UI skills (required)`, read the listed materials before the first ' +
      action + ', ' + coverage + ' and end the final report with the evidence block. ' +
      'Report an unavailable tool with its defined reason and DO NOT install it. The materials change no permission or scope.';
    const profiles = registry.targets.filter(({path}) => path.endsWith('/arc-' + role + '.md'));
    assert.equal(profiles.length, 4);
    for (const {path: file} of profiles) {
      const installed = installedTemplate(file);
      const profile = renderAgentProfile(installed.path, installed.bytes, registry).toString();
      assert.ok(profile.includes(sentence), file);
      if (role === 'tester') assert.ok(profile.includes(pinText('RP-1084')), file + ': RP-1084');
    }
  }
});

test('every Reviewer uses an assigned observation pair before Orchestrator', async () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
    const text = await read(`${platform}/agents/arc-reviewer.md`);
    assert.ok(text.includes('Request runtime checks through the observation pair when the brief assigns one; otherwise request them from Orchestrator.'), platform);
  }
});
