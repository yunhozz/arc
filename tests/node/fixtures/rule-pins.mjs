import {readAgentTemplate} from './agent-source.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentsBlockBody } from '../../../lib/installer/global-config.mjs';
import { renderAgentProfile } from '../../../lib/prompts/render.mjs';
import { effectiveText } from './effective-doc.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const registry = JSON.parse(read('lib/prompts/agent-fragments.json'));
export const ws = (text) => text.replace(/\s+/g, ' ');

export function targetText(platform, doc) {
  if (doc === 'bootstrap') return agentsBlockBody(`/Users/u/.${platform}`, '/Users/u', 'en', platform);
  if (doc === 'shared:handoff-worktree') return read('shared/skill/references/handoff-worktree.md');
  if (doc.startsWith('agent:')) {
    const ext = platform === 'codex' ? 'toml' : 'md';
    const name = `arc-${doc.slice('agent:'.length)}.${ext}`;
    return renderAgentProfile(`${platform}/agents/${name}`, readAgentTemplate(platform, name), registry).toString();
  }
  return effectiveText(platform, doc);
}

function main([command, ...args]) {
  const positionalCount = command === 'set' ? 2 : 0;
  const options = args.slice(positionalCount);
  const fixtureOverride = options.length === 2 && options[0] === '--fixture' &&
    options[1] && !options[1].startsWith('--');
  if (!['check', 'set', 'next-id'].includes(command) || args.length < positionalCount ||
      (options.length && !fixtureOverride)) {
    throw new Error('Usage: rule-pins.mjs check | set <id> <text> | next-id [--fixture <path>]');
  }
  const file = fixtureOverride ? options[1] : fileURLToPath(new URL('./rule-pins.json', import.meta.url));
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (command === 'set') {
    const [id, text] = args;
    const rule = data.rules.find(rule => rule.id === id);
    if (!rule) throw new Error(`Unknown rule pin: ${id}`);
    rule.text = text;
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
    return;
  }
  if (command === 'next-id') {
    const largest = Math.max(0, ...data.rules.map(rule => Number(rule.id.slice(3))));
    console.log(`RP-${largest + 1}`);
    return;
  }
  const texts = new Map();
  for (const {id, doc, platforms, text} of data.rules) {
    const pin = ws(text);
    for (const platform of platforms) {
      const key = `${platform}/${doc}`;
      if (!texts.has(key)) texts.set(key, ws(targetText(platform, doc)));
      if (!texts.get(key).includes(pin)) {
        console.log(`${id}/${platform}`);
        process.exitCode = 1;
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
