import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {loadPairReferences, referenceSection} from '../../lib/runtime/pair-reference.mjs';
import {PAIR_REFERENCE_TEXT, pairHome, writePairReferences} from './pair-fixtures.mjs';

test('the shipped references give a bridge member its rules without the token steps', async t => {
  const hostHome = await pairHome(t);
  await fs.cp(new URL('../../shared/skill/references/', import.meta.url), path.join(hostHome, 'skills/arc/references'), {recursive: true});
  for (const role of ['arc_implementer', 'arc_tester', 'arc_reviewer']) {
    const text = await loadPairReferences({hostHome, role});
    assert.ok(text, role);
    for (const part of ['## Pair roles', '## Pair messages', '### Without a token']) assert.ok(text.includes(part), part);
    for (const part of ['### With a token', '`pair_wait` status', '## Orchestrator procedure']) assert.ok(!text.includes(part), part);
    assert.equal(text.includes('test-driven-development.md'), role === 'arc_implementer');
    assert.ok(Buffer.byteLength(text) < 98304, 'at least half of the brief stays free');
  }
});

test('a section ends at the next heading of its level and ignores fenced text', () => {
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'pair-roles'), '## Pair roles\n\nROLE RULES');
  const messages = referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages');
  for (const text of ['## not a heading', 'REVIEW RULES', 'TOKEN STEPS', 'BLOCK RULES']) assert.ok(messages.includes(text), text);
  assert.ok(!messages.includes('NOT ATTACHED') && !messages.includes('pair-next'));
  const short = referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages', 'pair-messages-token');
  assert.ok(!short.includes('TOKEN STEPS') && !short.includes('With a token') && short.includes('REVIEW RULES') && short.includes('BLOCK RULES'));
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'missing'), null);
  assert.equal(referenceSection(PAIR_REFERENCE_TEXT, 'pair-messages', 'missing'), null);
});

test('only the Implementer gets the TDD text and every text names its file', async t => {
  const hostHome = await pairHome(t), root = await writePairReferences(hostHome);
  const [implementer, tester] = await Promise.all(['arc_implementer', 'arc_tester'].map(role => loadPairReferences({hostHome, role})));
  for (const text of [implementer, tester]) {
    assert.ok(text.startsWith(`# ${path.join(root, 'pair-collaboration-common.md')}\n`));
    assert.match(text, /Reading it here is the same as reading that file/);
    assert.ok(text.includes('ROLE RULES') && text.includes('MESSAGE RULES') && !text.includes('TOKEN STEPS'));
  }
  assert.ok(implementer.includes(`# ${path.join(root, 'superpowers/test-driven-development.md')}\n`) && implementer.includes('TDD RULES'));
  assert.ok(!tester.includes('TDD RULES'));
});

test('a missing, linked or incomplete reference gives no text', async t => {
  const role = 'arc_implementer', break_ = async change => {
    const hostHome = await pairHome(t), root = await writePairReferences(hostHome);
    await change(root);
    return loadPairReferences({hostHome, role});
  };
  const common = 'pair-collaboration-common.md', tdd = 'superpowers/test-driven-development.md';
  assert.equal(await break_(root => fs.rm(path.join(root, tdd))), null);
  assert.equal(await break_(root => fs.writeFile(path.join(root, common), PAIR_REFERENCE_TEXT.replace('<a id="pair-messages-token"></a>', ''))), null);
  if (process.platform !== 'win32') assert.equal(await break_(async root => {
    await fs.rename(path.join(root, common), path.join(root, 'other.md'));
    await fs.symlink(path.join(root, 'other.md'), path.join(root, common));
  }), null);
});
