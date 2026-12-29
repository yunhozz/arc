import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateCooperativeCommand } from '../../lib/runtime/cooperative-schema.mjs';

test('cooperative CLI examples cover the task lifecycle and pass input validation', () => {
  const guide = new URL('../../shared/skill/references/cooperative-cli.md', import.meta.url);
  assert.ok(fs.existsSync(guide), 'cooperative-cli.md is missing');
  const markdown = fs.readFileSync(guide, 'utf8');
  const blocks = [...markdown.matchAll(/^```json (\S+)\s*\r?\n([\s\S]*?)^```$/gm)];
  assert.ok(blocks.length, 'expected command-labelled JSON examples');

  const examples = new Set();
  for (const [, command, body] of blocks) {
    const input = JSON.parse(body);
    if (command === 'handoff-record') {
      assert.deepEqual(Object.keys(input).sort(), ['contentHash', 'name', 'sourcePath']);
      assert.match(input.contentHash, /^sha256:[a-f0-9]{64}$/);
      assert.match(input.sourcePath, /^\//);
      assert.ok(typeof input.name === 'string' && input.name.length);
    } else {
      validateCooperativeCommand({ command, input });
    }
    if (command === 'record') {
      if (input.evidence.kind === 'unresolved-disposition') examples.add('unresolved disposition');
      if (input.evidence.kind === 'acceptance-evidence') examples.add('task registration');
      if (input.evidence.kind === 'approval' && input.evidence.data.documentRevision) {
        examples.add('document revision approval');
      }
    } else if (command === 'prepare') {
      examples.add(`prepare ${input.operation}`);
      if (input.arguments?.descriptor?.kind === 'final-test') examples.add('prepare final-mode Tester check');
    } else {
      examples.add(command);
      if (input.result?.data?.descriptor?.kind === 'final-test') examples.add('record final-mode Tester result');
    }
  }

  for (const example of ['task registration', 'document revision approval', 'handoff-record',
    'prepare check', 'prepare review', 'prepare final-mode Tester check', 'record final-mode Tester result', 'unresolved disposition', 'prepare accept', 'prepare commit', 'result', 'reconcile']) {
    assert.ok(examples.has(example), `missing example: ${example}`);
  }
});

test('pair collaboration examples match the runtime checks', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems, parsePairBlock} = await import('../../lib/runtime/pair-relay.mjs');
  const {pairRecord} = await import('./pair-fixtures.mjs');
  const text = fs.readFileSync(new URL('../../shared/skill/references/pair-collaboration-common.md', import.meta.url), 'utf8');
  const examples = [...text.matchAll(/<!-- pair-example: (pair-[a-z]+) -->\s*```json\n([\s\S]*?)\n```/g)];
  assert.deepEqual([...new Set(examples.map(([, command]) => command))].sort(), ['pair-control', 'pair-open', 'pair-status']);
  for (const [, command, json] of examples) assert.deepEqual(pairInputProblems(command, JSON.parse(json)), [], command);
  const block = parsePairBlock(text.slice(0, text.lastIndexOf('<!-- arc-pair-message:end -->') + 29));
  const pair = pairRecord({checks: [{id: 'K1', descriptor: {}}], turn: {...pairRecord().turn, seq: 2, actor: 'arc_tester', next: 'verify'}});
  assert.deepEqual(messageProblems({pair, role: 'arc_tester', ...block}), []);
  for (const kind of ['final-test-fix', 'review-fix', 'draft-questions', 'review-observation']) assert.ok(!text.includes(kind), kind);
});
