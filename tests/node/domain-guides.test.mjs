import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const directory = new URL('../../shared/skill/references/domains/', import.meta.url);
const DOMAINS = ['ai', 'backend', 'data', 'embedded', 'frontend', 'game', 'infra', 'library'];
const HEADINGS = ['Applies to', 'Settle in design', 'Checks and evidence', 'Hard to test first', 'Environment limits', 'Risks that need approval'];
const files = DOMAINS.map(name => `${name}.md`);
const read = name => fs.readFileSync(new URL(name, directory), 'utf8');

test('domain guides are nine short English files', () => {
  assert.deepEqual(fs.readdirSync(directory).sort(), [...files, 'common.md'].sort());
  for (const name of [...files, 'common.md']) {
    const text = read(name);
    assert.ok(Buffer.byteLength(text) <= 4000, `${name}: ${Buffer.byteLength(text)} bytes`);
    assert.doesNotMatch(text, /[ㄱ-ㆎ가-힣]/, name);
  }
});

test('every domain guide follows the shared outline and relaxes no rule', () => {
  for (const name of files) {
    const text = read(name);
    assert.match(text, /^# .+ guide\n\nThis guide adds to ARC rules and relaxes none of them\.\n/, name);
    assert.deepEqual((text.match(/^## .+$/gm) ?? []).map(line => line.slice(3)), HEADINGS, name);
    for (const section of text.split(/^## .+$/m).slice(1)) assert.ok(section.trim(), `${name}: empty section`);
  }
});

test('common.md links every domain guide and has no broken link', () => {
  const links = [...read('common.md').matchAll(/\]\(([^)]+)\)/g)].map(match => match[1]);
  assert.deepEqual([...new Set(links)].sort(), files);
  for (const link of links) assert.ok(fs.existsSync(new URL(link, directory)), link);
});
