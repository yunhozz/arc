import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import referenceParts from './reference-parts.json' with {type: 'json'};

const repository = fileURLToPath(new URL('../../../', import.meta.url));

export function sharedText(name, root = repository) {
  const directory = path.join(root, 'shared', 'skill', 'references');
  if (Object.hasOwn(referenceParts, name)) {
    return referenceParts[name].map(({file}, index) => {
      const text = fs.readFileSync(path.join(directory, file), 'utf8');
      return index === 0 ? text : text.replace(/^# [^\r\n]+\r?\n\r?\nRead when: [^\r\n]+\r?\n\r?\n/, '');
    }).join('\n');
  }
  const file = path.join(directory, `${name}-common.md`);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function documentParts(platform, name, root) {
  const relative = name === 'core' ? 'SKILL.md' : `references/${name}.md`;
  const platformText = fs.readFileSync(path.join(root, platform, 'skill', relative), 'utf8');
  if (name === 'core') return [platformText];
  const shared = sharedText(name, root);
  return shared === null ? [platformText] : [platformText, shared];
}

export function effectiveText(platform, name, root = repository) {
  return documentParts(platform, name, root).join('\n');
}

function sections(text, heading) {
  const level = heading.match(/^#+/)[0].length;
  const lines = text.split(/\r?\n/);
  const matches = [];
  for (let start = 0; start < lines.length; start++) {
    if (lines[start] !== heading) continue;
    let end = start + 1;
    while (end < lines.length && !new RegExp(`^#{1,${level}}[ \\t]+`).test(lines[end])) end++;
    matches.push(lines.slice(start, end).join('\n'));
  }
  return matches;
}

export function effectiveSection(platform, name, heading, root = repository) {
  const [local, shared] = documentParts(platform, name, root);
  const [section] = sections(local, heading);
  if (section === undefined) throw new Error(`Missing heading in ${platform}/${name}: ${heading}`);
  return [section, ...sections(shared ?? '', heading)].join('\n');
}
