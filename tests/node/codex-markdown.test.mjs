import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import test from 'node:test';
import {parseToml} from '../../lib/models/config.mjs';
import {agentTemplateFile} from '../../lib/platforms/agent-templates.mjs';
import {compile} from '../../lib/platforms/formats/codex-markdown.mjs';

const role = 'arc_planner';
const description = 'Draft implementation plans for Orchestrator';
const body = '# Planner\n\nbody\n';
const roles = ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer'];
const repo = new URL('../../', import.meta.url);

function source({name = role, summary = description, instructions = body} = {}) {
  return `---\nname: ${name}\ndescription: ${summary}\n---\n\n${instructions}`;
}

test('agentTemplateFile maps role ids to md names', () => {
  for (const suffix of roles) {
    assert.equal(agentTemplateFile(`arc_${suffix}`), `arc-${suffix}.md`);
  }
});

test('codex sources follow the md template shape', () => {
  const sources = new URL('codex/agents/', repo);
  assert.deepEqual(readdirSync(sources).sort(), roles.map(suffix => `arc-${suffix}.md`).sort());
  for (const suffix of roles) {
    const file = `arc-${suffix}.md`;
    const text = readFileSync(new URL(file, sources), 'utf8');
    const title = `# ${suffix[0].toUpperCase()}${suffix.slice(1)}`;
    assert.match(text, new RegExp(`^---\\nname: arc_${suffix}\\ndescription: [^\\n]+\\n---\\n\\n`));
    assert.ok(text.split('\n---\n\n')[1].startsWith(`${title}\n\n{{ARC_OUTPUT_LANGUAGE_POLICY}}`), file);
    for (const platform of ['claude', 'gemini', 'grok']) {
      const peer = readFileSync(new URL(`${platform}/agents/${file}`, repo), 'utf8');
      assert.equal(peer.slice(peer.indexOf('\n---\n') + 5).match(/^# .*$/m)?.[0], title, `${platform}/${file}`);
    }
  }
});

test('codex sources compile and round-trip', () => {
  for (const suffix of roles) {
    const bytes = readFileSync(new URL(`codex/agents/arc-${suffix}.md`, repo));
    const text = bytes.toString('utf8');
    const [, name, summary] = text.split('\n', 3);
    const instructions = text.slice(text.indexOf('\n---\n\n') + '\n---\n\n'.length);
    assert.deepEqual({...parseToml(compile(bytes, `arc_${suffix}`).toString())}, {
      name: name.slice('name: '.length),
      description: summary.slice('description: '.length),
      developer_instructions: instructions,
    });
  }
});

test('compile emits the exact TOML template', () => {
  const expected = Buffer.from(
    'name = "arc_planner"\ndescription = "Draft implementation plans for Orchestrator"\n'
    + 'developer_instructions = """\n# Planner\n\nbody\n"""\n',
  );
  assert.deepEqual(compile(Buffer.from(source()), role), expected);
});

test('compile round-trips escaped bodies', () => {
  for (const instructions of ['a\\b\n', 'x"""y\n', 'x""""y\n', '""""""\n', 'tab\there\n']) {
    const input = new TextEncoder().encode(source({instructions}));
    const parsed = parseToml(compile(input, role).toString());
    assert.deepEqual(Object.keys(parsed).sort(), ['description', 'developer_instructions', 'name']);
    assert.equal(parsed.name, role);
    assert.equal(parsed.description, description);
    assert.equal(parsed.developer_instructions, instructions);
  }
});

test('compile keeps a mid-sentence apostrophe', () => {
  const summary = "Implement Orchestrator's brief";
  const parsed = parseToml(compile(Buffer.from(source({summary})), role).toString());
  assert.equal(parsed.description, summary);
});

for (const [mismatch, replacement] of [
  ['an extra key', '"Draft implementation plans for Orchestrator"\nextra = true'],
  ['a changed value', '"Different description"'],
]) {
  test(`compile rejects generated TOML with ${mismatch}`, ({mock}) => {
    const stringify = JSON.stringify;
    mock.method(JSON, 'stringify', (value, ...args) =>
      value === description ? replacement : stringify(value, ...args));

    assert.throws(() => compile(Buffer.from(source()), role), {
      code: 'ARC_TARGET_CONFIGURATION',
      message: 'Generated Codex agent TOML does not match the template',
    });
  });
}

test('compile rejects a C1 control character inside a frontmatter value', () => {
  assert.throws(() => compile(Buffer.from(source({summary: 'a\u0085b'})), role), {
    code: 'ARC_TARGET_CONFIGURATION',
    message: 'Invalid Codex agent frontmatter value: description',
  });
});

test('compile rejects invalid sources', () => {
  const valid = source();
  const invalid = [
    ['malformed UTF-8', Buffer.concat([Buffer.from(valid), Buffer.from([0xff])])],
    ['leading BOM', `\ufeff${valid}`],
    ['embedded BOM', source({instructions: 'a\ufeffb\n'})],
    ['CRLF', source({instructions: 'a\r\nb\n'})],
    ['C0 control character', source({instructions: 'a\u0001b\n'})],
    ['DEL', source({instructions: 'a\u007fb\n'})],
    ['swapped keys', `---\ndescription: ${description}\nname: ${role}\n---\n\n${body}`],
    ['extra key', valid.replace('\n---\n', '\nmodel: example\n---\n')],
    ['missing closing fence', valid.replace('\n---\n', '\n')],
    ['missing blank line', valid.replace('\n---\n\n', '\n---\n')],
    ['extra blank line', valid.replace('\n---\n\n', '\n---\n\n\n')],
    ['empty body', source({instructions: ''})],
    ['missing final newline', source({instructions: 'body'})],
    ['mismatched role', source({name: 'arc_tester'})],
    ['unknown role', source({name: 'arc_unknown'}), 'arc_unknown'],
  ];
  for (const summary of [
    '', ' leading', 'trailing ', 'a: b', 'a #b', 'a\tb', 'a\u2028b', 'a\u2029b',
    ...['"', "'", '[', ']', '{', '}', ',', '%', '@', '`', '!', '&', '*', '|', '>', '- ', '? ', ': ']
      .map(prefix => `${prefix}text`),
  ]) {
    invalid.push([`invalid description ${JSON.stringify(summary)}`, source({summary})]);
  }

  for (const [label, input, requestedRole = role] of invalid) {
    assert.throws(() => compile(Buffer.from(input), requestedRole), {code: 'ARC_TARGET_CONFIGURATION'}, label);
  }
});
