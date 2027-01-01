import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import referenceParts from './fixtures/reference-parts.json' with {type: 'json'};

const root = new URL('../../', import.meta.url), shared = 'shared/skill/references/';
const read = name => fs.readFileSync(new URL(name, root), 'utf8');
const list = directory => fs.readdirSync(new URL(directory, root)).filter(name => name.endsWith('.md'));
const parts = Object.entries(referenceParts).flatMap(([topic, files]) => files.map((part, index) => ({
  ...part, topic, owner: topic === 'cooperative-cli' ? 'handoff' : topic, base: index === 0 && topic !== 'cooperative-cli',
})));
const splitFiles = new Set(parts.map(part => part.file));
const anchorsOf = text => [...text.matchAll(/<a\s+id="([^"]+)"\s*>/g)].map(([, id]) => id);
const slugsOf = text => [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([, heading]) => heading.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-'));

test('a conditional section holds only its condition and links', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of list(`${platform}/skill/references/`)) {
    let conditional = false;
    for (const line of read(`${platform}/skill/references/${name}`).split('\n')) {
      if (/^#{1,6} /.test(line)) conditional = false;
      else if (line.endsWith('Otherwise skip to the next heading.')) conditional = true;
      else if (conditional) assert.match(line, /^$|^<a id=|^Shared text for this section: /, `${platform}/${name}`);
    }
  }
});

test('each split file states its condition right after its title', () => {
  for (const {file, readWhen} of parts) {
    const lines = read(shared + file).split('\n').filter(line => line.trim() && !line.startsWith('<a id='));
    assert.match(lines[0], /^# /, file);
    assert.equal(lines[1], `Read when: ${readWhen}.`, file);
  }
});

test('the skill table states the same conditions', () => {
  for (const platform of ['claude', 'codex']) {
    const rows = read(`${platform}/skill/SKILL.md`).split('\n').filter(line => line.startsWith('|'));
    for (const {file, owner, readWhen} of parts) {
      const row = rows.find(line => line.includes(`(references/${owner}.md)`));
      assert.ok(row?.includes(`\`${file}\`: ${readWhen}`), `${platform}/${file}`);
    }
  }
});

test('platform links state the same conditions', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const {file, owner, base, readWhen} of parts) {
    // Gemini and Grok open no pair, so their pair reference keeps its single link.
    if (owner === 'pair-collaboration' && ['gemini', 'grok'].includes(platform)) continue;
    const lines = read(`${platform}/skill/references/${owner}.md`).split('\n');
    const links = lines.flatMap((line, index) => line.startsWith(`Shared text for this section: [${file}#`) ? [index] : []);
    assert.ok(links.length, `${platform}/${file}`);
    for (const link of base ? links.slice(0, 1) : links) {
      let above = link - 1;
      while (lines[above] === '' || lines[above].startsWith('Shared text for this section: ')) above--;
      assert.equal(lines[above], `Read when: ${readWhen}.${base ? '' : ' Otherwise skip to the next heading.'}`, `${platform}/${file}`);
    }
  }
});

test('a condition never skips past the next heading', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of list(`${platform}/skill/references/`)) {
    assert.doesNotMatch(read(`${platform}/skill/references/${name}`), /skip this section/i, `${platform}/${name}`);
  }
});

test('policy blocks stay outside conditional sections', () => {
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) for (const name of ['coordination', 'handoff']) {
    const lines = read(`${platform}/skill/references/${name}.md`).split('\n');
    const block = lines.indexOf('[ARC role policy: contract begin]');
    assert.ok(block > 0, `${platform}/${name}`);
    const heading = lines.slice(0, block).findLastIndex(line => /^#{1,6} /.test(line));
    assert.ok(!lines.slice(heading, block).some(line => line.endsWith('Otherwise skip to the next heading.')), `${platform}/${name}`);
  }
});

test('each anchor of a split file exists once in the shared references', () => {
  // Three shared references each name their own section this way.
  const sections = {'instruction-and-input-provenance': ['coordination-common.md', 'handoff-prep-common.md', 'planning-common.md']};
  const holders = id => list(shared).flatMap(name => anchorsOf(read(shared + name)).filter(other => other === id).map(() => name)).sort();
  for (const file of splitFiles) for (const id of anchorsOf(read(shared + file))) {
    assert.deepEqual(holders(id), sections[id] ?? [file], `${file}#${id}`);
  }
});

test('links to split files resolve on every platform', () => {
  const targets = new Map([...splitFiles].map(file => [file, new Set([...anchorsOf(read(shared + file)), ...slugsOf(read(shared + file))])]));
  const sources = [shared, ...['claude', 'codex', 'gemini', 'grok'].map(name => `${name}/skill/references/`)]
    .flatMap(directory => list(directory).map(name => [directory + name, name]));
  for (const [source, name] of sources) for (const [, file, id] of read(source).matchAll(/\]\(([a-z-]+\.md)?#([^)]+)\)/g)) {
    const anchors = targets.get(file ?? (source.startsWith(shared) ? name : ''));
    if (anchors) assert.ok(anchors.has(id), `${source} -> ${file ?? ''}#${id}`);
  }
});
