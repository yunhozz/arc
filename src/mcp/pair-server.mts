import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {FastMCP, jsonSchemaAdapter} from '../../vendor/fastmcp/fastmcp.mjs';
import {readMcpConfig} from './config.mjs';
import type {McpConfig} from './config.mjs';
import {createCoreGuard, createRuntimeLoader, isRecord, readRuntimeCoreState, serverFailure, toolResponse} from './tools.mjs';
import type {RuntimeCoreState, RuntimeLoader} from './tools.mjs';

export const PAIR_TOOL_NAMES = Object.freeze(['pair_send', 'pair_wait'] as const);

const silentLogger = {debug() {}, info() {}, warn() {}, error() {}, log() {}};

type PairToolName = typeof PAIR_TOOL_NAMES[number];
type PairCall = (request: {userHome: string; env: NodeJS.ProcessEnv; input: unknown}) => Promise<object>;

interface PairRuntime {
  sendPairMessage: PairCall;
  waitPairTurn: PairCall;
}

interface PairHandlerOptions {
  userHome: string;
  readConfig: () => Pick<McpConfig, 'enabled'> & {packageVersion?: unknown};
  env: NodeJS.ProcessEnv;
  loadRuntime?: RuntimeLoader<PairRuntime>;
  readCore?: (userHome: string) => RuntimeCoreState;
}

const RUNTIME_CALLS: Readonly<Record<PairToolName, keyof PairRuntime>> = Object.freeze({
  pair_send: 'sendPairMessage', pair_wait: 'waitPairTurn',
});

const PAIR_TOOLS: Readonly<Record<PairToolName, {description: string; inputSchema: object}>> = Object.freeze({
  pair_send: {
    description: "Send this turn's one message to your pair partner. Requires the pair token from your brief.",
    inputSchema: {
      type: 'object', required: ['token', 'seq', 'kind', 'body'],
      properties: {token: {type: 'string'}, seq: {type: 'integer'}, kind: {type: 'string'}, body: {type: 'object'}},
    },
  },
  pair_wait: {
    description: 'Wait for your next turn in the pair, or for its pause or end. Requires the pair token from your brief.',
    inputSchema: {
      type: 'object', required: ['tokens'],
      properties: {
        tokens: {type: 'array', items: {type: 'string'}},
        waitMs: {type: 'integer', description: 'From 0 through 570000. The default is 570000.'},
      },
    },
  },
});

// tools/list advertises the input shape; the runtime checks the values and answers with its own error codes.
function toolParameters(inputSchema: object) {
  return {'~standard': {
    ...jsonSchemaAdapter({type: 'object'})['~standard'],
    jsonSchema: {input: () => inputSchema, output: () => inputSchema},
  }};
}

export function createPairHandler({
  userHome, readConfig, env,
  loadRuntime = createRuntimeLoader<PairRuntime>({
    userHome, entry: 'pairService', requiredExports: Object.values(RUNTIME_CALLS),
  }),
  readCore = readRuntimeCoreState,
}: PairHandlerOptions) {
  const guard = createCoreGuard({userHome, readCore, runtimeLoader: loadRuntime});
  return async (name: string, input: unknown) => {
    if (!Object.hasOwn(RUNTIME_CALLS, name)) throw new RangeError(`Unknown ARC pair tool: ${name}`);
    const config = readConfig();
    if (config.enabled === false) return serverFailure('server_disabled', 'The ARC MCP server is disabled.');
    const loaded = await guard.load(config.packageVersion);
    if ('content' in loaded) return loaded;
    try {
      const result = await loaded.runtime[RUNTIME_CALLS[name as PairToolName]]({userHome, env, input});
      return {...toolResponse(result, {}), isError: isRecord(result) && isRecord(result.error)};
    } catch {
      return serverFailure('runtime_threw', 'The ARC runtime threw an exception.');
    }
  };
}

export async function startPairServer(
  {userHome = os.homedir(), env = process.env}: {userHome?: string; env?: NodeJS.ProcessEnv} = {},
): Promise<void> {
  const started = readMcpConfig(userHome).config;
  // The package version keeps its start value, as in the HTTP server. Without a readable config the server is disabled.
  const readConfig = () => {
    const {config} = readMcpConfig(userHome);
    return {enabled: config?.enabled ?? false, packageVersion: started?.packageVersion ?? config?.packageVersion};
  };
  const handle = createPairHandler({userHome, readConfig, env});
  const version = typeof started?.packageVersion === 'string' ? started.packageVersion : '0.0.0';
  const server = new FastMCP({name: 'arc-pair', version, logger: silentLogger});
  for (const name of PAIR_TOOL_NAMES) {
    const {description, inputSchema} = PAIR_TOOLS[name];
    server.addTool<unknown>({
      name, description, parameters: toolParameters(inputSchema),
      execute: async input => {
        const {content, isError} = await handle(name, input);
        return {content, isError};
      },
    });
  }
  await server.start({transportType: 'stdio'});
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  // A pending pair_wait would otherwise keep the process alive after its client is gone.
  process.stdin.once('end', () => process.exit(0));
  startPairServer().catch(() => process.exit(1));
}
