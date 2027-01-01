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
    ['coordination-bridge-common.md', '<a id="bridge-commit-window"></a>'],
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
  const dispatch = read(refs + 'coordination-dispatch-common.md');
  assert.equal(dispatch.includes('DO NOT prepare the next dispatch of the same workflow'), false);
  assert.match(dispatch, /holds only dispatches that depend on that dispatch's result/);
  const bridge = read(refs + 'coordination-bridge-common.md');
  assert.match(bridge, /makes no commit, branch move or other ref change in that worktree\. This applies to every bridge role/);
  const steps = section(bridge, 'bridge-commit-window').split('\n').filter(line => /^\d\. /.test(line));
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

test('AC14 excludes artifact-only checks from shared artifact classification', () => {
  const planning = section(read(refs + 'planning-common.md'), 'parallel-plan-fields');
  const classification = planning.split('\n').find(line => line.startsWith('**Shared artifact classification:**'));
  assert.match(classification, /Exclude .*own Check.*fail only because of a mismatch with that artifact/);
});

test('AC14 defines deferred check handling once in Task mode and cites it from the Tester fragment', () => {
  const verification = read(refs + 'verification-common.md');
  const taskMode = verification.slice(verification.indexOf('**Task mode**'), verification.indexOf('<a id="concurrent-task-overlap">'));
  const paragraphs = taskMode.split('\n\n').filter(text => text.startsWith('**Deferred artifacts:**'));
  assert.equal(paragraphs.length, 1);
  assert.equal(sources.reduce((sum, name) => sum + count(read(name), '**Deferred artifacts:** DO NOT run'), 0), 1);
  assert.match(paragraphs[0], /DO NOT run .*deferredChecks.*report each as `deferred`/);
  assert.match(paragraphs[0], /Run the required pinning search and the pinning tests/);
  assert.match(paragraphs[0], /caused only by a mismatch.*as `deferred`/);
  assert.ok(
    /Deferred Artifacts table[^.]*\]\(planning-common\.md#parallel-plan-fields\)/.test(paragraphs[0])
      && !paragraphs[0].includes('artifact in `deferredArtifacts`'),
    'deferred mismatch handling must use the plan table as its source',
  );
  assert.match(paragraphs[0], /any other failure is a finding/);
  const testerSteps = fragment('tester.verification-steps');
  assert.match(testerSteps, /deferredChecks.*Deferred Artifacts table.*verification-common\.md#test-scope-and-result-comparison/);
  assert.doesNotMatch(testerSteps, /deferredArtifacts/);
});

test('AC15 chooses commit timing from bridge dispatch state in the worktree', () => {
  const commit = read(refs + 'commit-common.md');
  assert.doesNotMatch(commit, /On the native route/);
  assert.match(commit, /bridge dispatch whose workspace is that worktree.*`starting`.*`running`.*`unknown`.*bridge-commit-window.*whatever route.*otherwise commit/);
  const window = section(read(refs + 'coordination-bridge-common.md'), 'bridge-commit-window');
  assert.match(window, /Without a starting, running or unknown bridge dispatch in the worktree, commit right after acceptance/);
  const intro = window.split('\n').find(line => line.startsWith('Use this '));
  assert.ok(intro?.includes("before recording a verified task's progress while a bridge dispatch"), 'the window must open before progress is recorded');
  const thirdStep = window.split('\n').find(line => line.startsWith('3. '));
  assert.ok(thirdStep?.includes('record, stage, accept and commit'), 'the third step must cover the whole commit order');
  assert.ok(commit.includes('record, stage, accept and commit tasks under the [bridge commit window]'), 'commit guidance must match the window order');
});

test('AC16 blocks resuming a dispatch in the worktree during its bridge commit window', () => {
  const window = section(read(refs + 'coordination-bridge-common.md'), 'bridge-commit-window');
  const firstStep = window.split('\n').find(line => line.startsWith('1. '));
  assert.match(firstStep, /resume no dispatch.*whose workspace is that worktree/);
});

test('AC16 waits for bridge-window commits before reusing the overlap Tester', () => {
  const overlap = section(read(refs + 'verification-common.md'), 'concurrent-task-overlap');
  assert.match(overlap, /accepted and, while a bridge commit window is open, committed.*reuses the same Tester/);
});
