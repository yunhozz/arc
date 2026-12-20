import assert from 'node:assert/strict';
import test from 'node:test';
import {createUiProvenance, selectAgentBrowserFiles, selectUiUxFiles, validateUiSkillFiles} from '../../lib/installer/ui-skills.mjs';

const required = ['SKILL.md', 'references/quick-reference.md', 'references/pro-rules.md', 'scripts/search.py',
  'scripts/core.py', 'scripts/design_system.py', 'scripts/reasoning_contract.py', 'scripts/preview.py'];
const excluded = ['scripts/validate_data.py', 'scripts/tests/test_core.py', 'data/google-font-licenses.json', 'data/phosphor-icons-upstream.json'];
const file = text => ({type: 'file', bytes: Buffer.from(text)});
const entries = () => new Map([...required, ...excluded].map(name => [name, file(name)]));
const license = Buffer.from('MIT');
const prefix = 'shared/skill/references/';
const ui = {skill: 'ui-ux-pro-max', source: {type: 'git', repository: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill', revision: 'c'.repeat(40)}};
const browser = {skill: 'agent-browser', source: {type: 'npm', package: 'agent-browser', version: '0.45.1', integrity: 'sha512-YQ=='}};
const browserEntries = () => new Map(['LICENSE', 'skill-data/core/SKILL.md', 'skill-data/dogfood/SKILL.md',
  'skill-data/dogfood/templates/dogfood-report-template.md', 'skill-data/dogfood/references/issue-taxonomy.md', 'bin/agent-browser']
  .map(name => [name, file(name)]));

test('SKILL.md becomes guide.md and excluded files are dropped', () => {
  const files = selectUiUxFiles(entries(), license);
  assert.equal(files.get('guide.md').source, '.claude/skills/ui-ux-pro-max/SKILL.md');
  assert.equal(files.get('LICENSE').source, 'LICENSE');
  for (const name of ['SKILL.md', ...excluded]) assert.equal(files.has(name), false, name);
});
test('agent-browser publishes only the five approved files', () => {
  assert.deepEqual([...selectAgentBrowserFiles(browserEntries()).keys()].sort(), ['LICENSE', 'core/guide.md', 'dogfood/guide.md',
    'dogfood/references/issue-taxonomy.md', 'dogfood/templates/dogfood-report-template.md']);
});
test('an unknown upstream file or a symlink fails with its path', () => {
  assert.throws(() => selectUiUxFiles(entries().set('data/new.bin', file('x')), license), /data\/new\.bin/);
  assert.throws(() => selectUiUxFiles(entries().set('data/link.csv', {type: 'symlink'}), license), /data\/link\.csv/);
});
for (const name of required) test(`a missing required file fails: ${name}`, () => {
  const upstream = entries();
  upstream.delete(name);
  assert.throws(() => selectUiUxFiles(upstream, license), {message: new RegExp(name.replaceAll('.', '\\.'))});
});
test('unchanged source and hashes keep fetchedAt', () => {
  const input = {...ui, files: selectUiUxFiles(entries(), license)};
  const first = JSON.parse(createUiProvenance({...input, fetchedAt: '2026-12-19T00:00:00.000Z'}));
  const second = JSON.parse(createUiProvenance({...input, previous: first, fetchedAt: '2026-12-20T00:00:00.000Z'}));
  assert.equal(second.fetchedAt, '2026-12-19T00:00:00.000Z');
  assert.deepEqual(Object.keys(first.files), Object.keys(first.files).sort());
});

test('payload validation rejects drift', () => {
  const payload = new Map();
  for (const input of [{...ui, files: selectUiUxFiles(entries(), license)}, {...browser, files: selectAgentBrowserFiles(browserEntries())}]) {
    const base = prefix + input.skill + '/';
    for (const [name, {bytes}] of input.files) payload.set(base + name, bytes);
    payload.set(base + 'provenance.json', createUiProvenance(input));
  }
  const pkg = {optionalDependencies: {'agent-browser': '0.45.1'}};
  validateUiSkillFiles(payload, pkg);
  assert.throws(() => validateUiSkillFiles(new Map(payload).set(prefix + 'agent-browser/extra', license), pkg));
  assert.throws(() => validateUiSkillFiles(new Map(payload).set(prefix + 'agent-browser/LICENSE', license), pkg));
  const provenance = prefix + 'agent-browser/provenance.json';
  const shape = {...JSON.parse(payload.get(provenance)), extra: true};
  assert.throws(() => validateUiSkillFiles(new Map(payload).set(provenance, Buffer.from(JSON.stringify(shape))), pkg));
  assert.throws(() => validateUiSkillFiles(payload, {optionalDependencies: {'agent-browser': '0.45.2'}}));
});
