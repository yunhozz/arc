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
