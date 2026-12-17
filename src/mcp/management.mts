import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {PLATFORMS} from './config.mjs';
import type {McpConfig} from './config.mjs';
import {PLATFORM_FIELD, cliResult, inputGuide, isRecord, serverFailure} from './tools.mjs';
import type {InputGuide, ServerError, ToolParams} from './tools.mjs';

// The server never imports lib/installer or home paths itself: management code is loaded from config.packageRoot.

export interface ServerState {
  pid: number;
  startedAt: string;
  port: number;
  enabled: boolean;
  registrations: unknown;
  recentErrors: unknown[];
}

// {exitCode, result}, or {serverError:{code,message}} when the management function reports a server-level failure.
type ManagementResult = Record<string, unknown>;
type ManagementCall = (args: Record<string, unknown>) => Promise<ManagementResult> | ManagementResult;

export interface ManagementApi {
  systemStatus: ManagementCall;
  watchEvents: ManagementCall;
  previewConfigure?: ManagementCall;
  applyConfigure?: ManagementCall;
}

interface ManagementTool {
  readonly name: string;
  readonly description: string;
  readonly readOnly: boolean;
  readonly inputGuide: InputGuide;
  readonly inputSchema: {
    readonly type: 'object';
    readonly additionalProperties: false;
    readonly required: readonly string[];
    readonly properties: Readonly<Record<string, object>>;
  };
}

const baseProperties = {platform: {enum: [...PLATFORMS]}, cwd: {type: 'string', minLength: 1}};
const baseRequired = ['platform', 'cwd'] as const;
const HOSTS = {type: 'array', minItems: 1, items: PLATFORM_FIELD, description: 'Required with mode apply; not allowed with reapply.'};
const MODE = {enum: ['apply', 'reapply']};
const configureOptional = {
  hosts: HOSTS,
  roles: {type: 'object', description: 'Mode apply only.'},
  settings: {type: 'object', description: 'Mode apply only.'},
};

// Input constraints of arc_watch_events are checked by the management module so that violations return invalid_request.
export const MANAGEMENT_TOOLS: readonly ManagementTool[] = Object.freeze([
  {
    name: 'arc_system_status',
    description: 'Read-only ARC status: server, shared runtime core, install mode, platforms and management lock. ' +
      'input: {checkUpdate?: boolean}.',
    readOnly: true,
    inputGuide: inputGuide({}, {checkUpdate: {type: 'boolean'}}),
    inputSchema: {
      type: 'object', additionalProperties: false, required: baseRequired,
      properties: {...baseProperties, input: {type: 'object'}},
    },
  },
  {
    name: 'arc_watch_events',
    description: 'Read-only snapshot of recent session activity events for the scope of cwd. ' +
      'input: {platforms?: string[], tail?: integer 0..200 (default 20), since?: ISO 8601 string, verbose?: boolean}.',
    readOnly: true,
    inputGuide: inputGuide({}, {
      platforms: {type: 'array', items: PLATFORM_FIELD},
      tail: {type: 'integer', minimum: 0, maximum: 200},
      since: {type: 'string', description: 'ISO 8601 timestamp.'},
      verbose: {type: 'boolean'},
    }),
    inputSchema: {
      type: 'object', additionalProperties: false, required: baseRequired,
      properties: {...baseProperties, input: {type: 'object'}},
    },
  },
  {
    name: 'arc_configure_preview',
    description: 'Read-only preview of an ARC Configure change with its confirmations and fingerprint. ' +
      'input: {mode: "reapply"} or {mode: "apply", hosts: platform[], roles?: {<role>: {platform?, model?, effort?}}, ' +
      'settings?: {language?, runMode?, maxConcurrentSubagents?}}.',
    readOnly: true,
    inputGuide: inputGuide({mode: MODE}, configureOptional),
    inputSchema: {
      type: 'object', additionalProperties: false, required: [...baseRequired, 'input'],
      properties: {...baseProperties, input: {type: 'object'}},
    },
  },
  {
    name: 'arc_configure_apply',
    description: 'Apply an ARC Configure change in place under the management lock. ' +
      'input: the arc_configure_preview input plus the fingerprint returned by that preview.',
    readOnly: false,
    inputGuide: inputGuide({mode: MODE, fingerprint: {type: 'string'}}, configureOptional),
    inputSchema: {
      type: 'object', additionalProperties: false, required: [...baseRequired, 'input'],
      properties: {...baseProperties, input: {type: 'object'}},
    },
  },
]);

const toolsByName = new Map(MANAGEMENT_TOOLS.map(tool => [tool.name, tool]));
const MANAGEMENT_FILE = ['lib', 'management', 'mcp-api.mjs'];

export function isManagementTool(name: string) {
  return toolsByName.has(name);
}

export function createManagementLoader(
  {importModule = url => import(url as unknown as string)}: {importModule?: (url: URL) => unknown} = {},
) {
  const loaded = new Map<string, Promise<ManagementApi>>();
  return (packageRoot: string) => {
    let api = loaded.get(packageRoot);
    if (!api) {
      const url = pathToFileURL(path.join(packageRoot, ...MANAGEMENT_FILE));
      api = Promise.resolve().then(() => importModule(url)).then((module: unknown) => {
        const candidate = module as Partial<ManagementApi>;
        if (typeof candidate?.systemStatus !== 'function' || typeof candidate.watchEvents !== 'function') {
          throw new TypeError('Missing management exports');
        }
        return candidate as ManagementApi;
      });
      const pending = api;
      loaded.set(packageRoot, pending);
      pending.catch(() => { if (loaded.get(packageRoot) === pending) loaded.delete(packageRoot); });
    }
    return api;
  };
}

interface ManagementHandlerOptions {
  readConfig: () => Pick<McpConfig, 'enabled' | 'homes' | 'env' | 'packageRoot'> & {packageVersion?: unknown};
  userHome: string;
  loadManagement: (packageRoot: string) => Promise<ManagementApi>;
  serverState: () => ServerState;
  loadedRuntimeHash: () => string | null;
}

function packageVersionOf(packageRoot: string): unknown {
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
    return isRecord(manifest) ? manifest.version : undefined;
  } catch {
    return undefined;
  }
}

export function createManagementHandler({readConfig, userHome, loadManagement, serverState, loadedRuntimeHash}: ManagementHandlerOptions) {
  return async (toolName: string, params: ToolParams) => {
    const config = readConfig();
    if (config.enabled === false) return serverFailure('server_disabled', 'The ARC MCP server is disabled.');
    if (!config.homes?.[params.platform]) {
      return serverFailure('platform_not_configured', 'The requested platform has no configured ARC home.');
    }
    if (!toolsByName.has(toolName)) throw new RangeError(`Unknown ARC management tool: ${toolName}`);

    const {packageRoot} = config;
    const unavailable = () => serverFailure('management_unavailable', 'The ARC management module is not available.');
    if (typeof packageRoot !== 'string' || !path.isAbsolute(packageRoot) ||
        typeof config.packageVersion !== 'string' || packageVersionOf(packageRoot) !== config.packageVersion) {
      return unavailable();
    }
    let api: ManagementApi;
    try {
      api = await loadManagement(packageRoot);
    } catch {
      return unavailable();
    }

    try {
      const base = {cwd: params.cwd, env: {...config.env}, userHome};
      // The request abort signal is deliberately not passed on: a started Configure apply always runs to its end.
      const call = {
        arc_system_status: () => api.systemStatus({
          ...base, input: params.input, loadedRuntimeHash: loadedRuntimeHash(), server: {packageVersion: config.packageVersion, ...serverState()},
        }),
        arc_watch_events: () => api.watchEvents({...base, input: params.input}),
        arc_configure_preview: () => api.previewConfigure!({...base, input: params.input}),
        arc_configure_apply: () => api.applyConfigure!({...base, input: params.input}),
      }[toolName]!;
      const outcome = await call();
      if (isRecord(outcome) && isRecord(outcome.serverError)) {
        const {code, message} = outcome.serverError as {code: ServerError; message: string};
        return serverFailure(code, String(message));
      }
      if (!isRecord(outcome) || !Number.isInteger(outcome.exitCode) || !('result' in outcome)) throw new TypeError('Invalid management result');
      return cliResult(outcome.exitCode as number, outcome.result);
    } catch {
      return serverFailure('management_threw', 'The ARC management function failed.');
    }
  };
}
