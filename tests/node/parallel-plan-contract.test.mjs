import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = name => fs.readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const refs = 'shared/skill/references/';
const platforms = ['claude', 'codex', 'gemini', 'grok'];
const sources = [
  ...fs.readdirSync(new URL('../../' + refs, import.meta.url)).filter(name => name.endsWith('.md')).map(name => refs + name),
  'lib/prompts/agent-fragments.json', ...platforms.map(name => `${name}/skill/SKILL.md`),
];
const count = (text, part) => text.split(part).length - 1;
const section = (text, id) => {
  const start = text.indexOf(`<a id="${id}"></a>`);
  assert.notEqual(start, -1, id);
  const end = text.indexOf('<a id="', start + 8);
  return text.slice(start, end === -1 ? undefined : end);
};
const fragment = id => JSON.parse(read('lib/prompts/agent-fragments.json')).fragments.find(entry => entry.id === id).text;

test('each parallel rule is defined in exactly one instruction source', () => {
  for (const [file, part] of [
    ['planning-common.md', '<a id="parallel-plan-fields"></a>'],
    ['planning-common.md', '| `Serial reason` |'],
    ['planning-common.md', 'pass without the up-to-date artifact'],
    ['coordination-common.md', '<a id="bridge-commit-window"></a>'],
    ['coordination-common.md', '| Implementer | `deferredArtifacts` |'],
    ['verification-common.md', '<a id="concurrent-task-overlap"></a>'],
    ['verification-common.md', 'imports or runs a module inside'],
  ]) {
    assert.equal(count(read(refs + file), part), 1, part);
    assert.equal(sources.reduce((sum, name) => sum + count(read(name), part), 0), 1, part);
  }
});

test('plan fields define the block, two header tables and ARC names only as an example', () => {
  const text = section(read(refs + 'planning-common.md'), 'parallel-plan-fields');
  for (const field of ['Batch', 'After', 'Paths', 'Shared', 'Serial reason']) {
    assert.ok(text.includes(`- ${field}: `) && text.includes(`| \`${field}\` |`), field);
  }
  assert.ok(text.includes('**Parallel:**') && text.includes('## Parallel Map') && text.includes('## Deferred Artifacts'));
  const rules = text.split('\n').filter(line => !line.startsWith('Example (ARC repository):')).join('\n');
  assert.doesNotMatch(rules, /MANIFEST\.sha256|installer-parity|rule-pins|update-manifest/);
});

test('commit, coordination and verification carry the execution rules', () => {
  assert.match(read(refs + 'commit-common.md'), /only to artifacts listed in the plan's Deferred Artifacts table/);
  assert.match(read(refs + 'commit-common.md'), /until the integration task is accepted and committed/);
  const coordination = read(refs + 'coordination-common.md');
  assert.equal(coordination.includes('DO NOT prepare the next dispatch of the same workflow'), false);
  assert.match(coordination, /holds only dispatches that depend on that dispatch's result/);
  assert.match(coordination, /makes no commit, branch move or other ref change in that worktree\. This applies to every bridge role/);
  const steps = section(coordination, 'bridge-commit-window').split('\n').filter(line => /^\d\. /.test(line));
  assert.equal(steps.length, 4);
  const overlap = section(read(refs + 'verification-common.md'), 'concurrent-task-overlap');
  for (const part of ['(a)', '(b)', '(c)', '`deferred-overlap`', 'every Implementer in the cycle', 'same Tester']) {
    assert.ok(overlap.includes(part), part);
  }
});

test('fragments and skills cite the definitions', () => {
  assert.match(fragment('planner.task-shape'), /planning-common\.md#parallel-plan-fields/);
  assert.match(fragment('tester.verification-steps'), /verification-common\.md#concurrent-task-overlap/);
  assert.match(fragment('tester.verification-steps'), /"no overlap"/);
  for (const platform of platforms) {
    assert.match(read(`${platform}/skill/SKILL.md`), /first ready batch concurrently within capacity.*planning\.md#dependency-and-readiness-record/);
  }
});
