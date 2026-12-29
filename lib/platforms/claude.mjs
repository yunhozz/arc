import path from 'node:path';
import {getPlatform} from '../runtime/platform-registry.mjs';
import * as format from './formats/markdown.mjs';
import {discoverAnthropicCatalog} from '../models/catalog-anthropic.mjs';

export const CLAUDE_INSTALLER = Object.freeze({
  runtime: getPlatform('claude'),
  defaultComposite: true,
  payloadPrefix: 'claude', instructionFile: 'CLAUDE.md', runtimeConfigFile: 'settings.json',
  globalPaths: Object.freeze(['CLAUDE.md', 'settings.json']),
  models: Object.freeze({staticCatalog: new URL('../models/claude-models.json', import.meta.url), effortField: getPlatform('claude').models.effortField, discover: discoverAnthropicCatalog}),
  profiles: Object.freeze({render: format.render, isOwnedStandalone: format.isOwnedStandalone, renameForRouting: format.renameForRouting}),
  runtimeConfig: Object.freeze({readConcurrency: format.readConcurrency, renderConcurrency: format.renderConcurrency, extraRender: null}),
  mcp: Object.freeze({
    supported: true, unsupportedReason: null, method: 'cli',
    configFile: ({userHome, env = {}}) => path.join(env.CLAUDE_CONFIG_DIR ?? userHome, '.claude.json'),
    minVersion: '1.0.27', versionCommand: Object.freeze(['claude', '--version']),
    pair: Object.freeze({supported: true, name: 'arc-pair'}),
  }),
  uninstallSummary: 'Claude settings.json native concurrency key is preserved.',
  isolationEnv: () => ({}),
});
