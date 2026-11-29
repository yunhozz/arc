import test from 'node:test';
import assert from 'node:assert/strict';
import {modelDisplayName} from '../../lib/models/display-name.mjs';

for (const [id, expected] of [
  ['gpt-6.2-sol', 'GPT 6.2 Sol'],
  ['gpt-5.5', 'GPT 5.5'],
  ['claude-opus-5-5', 'Claude Opus 5.5'],
  ['claude-opus-4-5-20251101', 'Claude Opus 4.5'],
  ['opus', 'Opus'],
  ['gemini-4-neon', 'Gemini 4 Neon'],
  ['grok-4.6', 'Grok 4.6'],
  ['openai/gpt-5.5', 'GPT 5.5'],
  ['opus[1m]', 'Opus'],
  ['', ''],
  ['vendor/20251101', 'vendor/20251101'],
]) {
  test(`formats the model ID ${JSON.stringify(id)} for display`, () => {
    assert.equal(modelDisplayName(id), expected);
  });
}
