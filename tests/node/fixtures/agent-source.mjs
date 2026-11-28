import {readFileSync} from 'node:fs';
import {agentTemplateFile} from '../../../lib/platforms/agent-templates.mjs';
import {compile} from '../../../lib/platforms/formats/codex-markdown.mjs';

const repo = new URL('../../../', import.meta.url);

export function readAgentTemplate(platform, installedName) {
  if (platform !== 'codex') return readFileSync(new URL(`${platform}/agents/${installedName}`, repo));

  const role = installedName.replace(/^arc-([a-z]+)\.toml$/, 'arc_$1');
  const source = new URL(`codex/agents/${agentTemplateFile(role)}`, repo);
  return compile(readFileSync(source), role);
}
