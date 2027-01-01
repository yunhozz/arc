import {AsyncLocalStorage} from 'node:async_hooks';
import {timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type {IncomingHttpHeaders, IncomingMessage, RequestListener, Server, ServerResponse} from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ensurePrivateDirectory, renameInDirectory} from '../../lib/safe-fs/private-dir.mjs';
import {FastMCP, jsonSchemaAdapter} from '../../vendor/fastmcp/fastmcp.mjs';
import {createActivity} from './activity.mjs';
import type {ErrorKind} from './activity.mjs';
import {createManagementHandler, createManagementLoader, MANAGEMENT_TOOLS} from './management.mjs';
import type {ManagementApi} from './management.mjs';
import {PLATFORMS, mcpPaths, pickEnv, readMcpConfig, readToken} from './config.mjs';
import type {McpConfig} from './config.mjs';
import {
  BATCH_TOOL, INPUT_GUIDES, STATUS_BATCH_TOOL, TOOLS, batchGuideSchema, batchInputSchema, createToolHandler,
  guideSchema, statusBatchInputSchema, toolGuideSchema, toolInputSchema,
} from './tools.mjs';
import type {ToolParams} from './tools.mjs';

const HOST = '127.0.0.1';
const MCP_ENDPOINT = '/mcp';
const STATUS_ENDPOINT = '/arc/status';
const REGISTRATION_STATES = new Set(['registered', 'not_registered', 'not_installed', 'unsupported', 'user_entry', 'failed']);
const LOG_MAX_BYTES = 1048576;
const silentLogger = {debug() {}, info() {}, warn() {}, error() {}, log() {}};

type Activity = ReturnType<typeof createActivity>;
type AuthResult = {ok: true} | {ok: false; status: 401 | 403};

interface ServerOptions {
  userHome: string;
  config: McpConfig;
  token: string;
  loadRuntime?: Parameters<typeof createToolHandler>[0]['loadRuntime'];
  readCore?: Parameters<typeof createToolHandler>[0]['readCore'];
  loadManagement?: (packageRoot: string) => Promise<ManagementApi>;
  now?: () => number;
  logFile?: string;
}

export function checkRequest(headers: IncomingHttpHeaders | Headers, {token, port}: {token: string; port: number}): AuthResult {
  const header = (key: string) => headers instanceof Headers ? headers.get(key) ?? undefined : headers[key];
  const hosts = [HOST + ':' + port, 'localhost:' + port];
  const origin = header('origin');
  if (!hosts.some(host => host === header('host')) ||
      (origin !== undefined && !hosts.some(host => origin === 'http://' + host))) {
    return {ok: false, status: 403};
  }

  const authorization = header('authorization');
  if (!token || typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
    return {ok: false, status: 401};
  }
  const provided = Buffer.from(authorization.slice(7));
  const expected = Buffer.from(token);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    return {ok: false, status: 401};
  }
  return {ok: true};
}

export function statusPayload({config, startedAt, pid, now, activity}: {
  config: McpConfig; startedAt: number; pid: number; now: () => number; activity: Activity;
}) {
  return {
    schema: 1,
    server: {
      packageVersion: config.packageVersion,
      pid,
      startedAt: new Date(startedAt).toISOString(),
      uptimeMs: Math.max(0, now() - startedAt),
      port: config.port,
      endpoint: MCP_ENDPOINT,
    },
    enabled: config.enabled,
    registrations: config.registrations ?? {},
    activity: activity.snapshot(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function selectStatusRegistrations(currentValue: unknown, startupValue: unknown) {
  const current = isRecord(currentValue) ? currentValue : undefined;
  const startup = isRecord(startupValue) ? startupValue : undefined;
  const registrations: Record<string, unknown> = {};
  for (const platform of PLATFORMS) {
    const entry = current?.[platform];
    const validEntry = isRecord(entry) && typeof entry.state === 'string' && REGISTRATION_STATES.has(entry.state) &&
      (entry.state !== 'failed' || (typeof entry.reason === 'string' && entry.reason.length > 0)) &&
      (entry.state !== 'unsupported' || entry.reason === 'child_isolation_unverified' || entry.reason === 'client_version_unsupported');
    const registration = validEntry ? entry : startup?.[platform];
    if (registration !== undefined) registrations[platform] = registration;
  }
  return registrations;
}

// Log folders this process has already made current-user-only (win32).
const protectedLogDirectories = new Set<string>();

// Creates each missing folder current-user-only and narrows the folder itself when it already exists.
function protectDirectory(directory: string) {
  const parent = path.dirname(directory);
  if (parent !== directory && !fs.existsSync(parent)) protectDirectory(parent);
  ensurePrivateDirectory(directory);
}

function writeLog(logFile: string, now: () => number, event: string) {
  const line = new Date(now()).toISOString() + ' ' + event + '\n';
  try {
    const directory = path.dirname(logFile);
    if (process.platform !== 'win32') fs.mkdirSync(directory, {recursive: true, mode: 0o700});
    else if (!protectedLogDirectories.has(directory) || !fs.existsSync(directory)) {
      // Every request logs, so a folder is checked only the first time and when it was removed.
      protectDirectory(directory);
      protectedLogDirectories.add(directory);
    }
    const size = fs.statSync(logFile, {throwIfNoEntry: false})?.size ?? 0;
    if (size + Buffer.byteLength(line) > LOG_MAX_BYTES) {
      // On win32 the server's own output keeps an earlier log open, which fs.renameSync cannot replace.
      if (process.platform !== 'win32') fs.renameSync(logFile, logFile + '.1');
      else renameInDirectory(directory, path.basename(logFile), path.basename(logFile) + '.1');
    }
    fs.appendFileSync(logFile, line, {mode: 0o600});
  } catch {
    // An unavailable log must not change the outcome of a request.
  }
}

// tools/call checks arguments with the checking schema; tools/list advertises the guide schema.
function toolParameters(check: object, guide: object) {
  return {'~standard': {
    ...jsonSchemaAdapter(check)['~standard'],
    jsonSchema: {input: () => guide, output: () => guide},
  }};
}

async function startHttp(server: FastMCP, port: number, gate: (port: number, delegate: RequestListener) => RequestListener) {
  const created: Server[] = [];
  const createServer = http.createServer;
  // The pinned bundle creates its HTTP server synchronously inside start().
  // Capture that handle only for this call, before yielding to another caller.
  http.createServer = (...args: unknown[]) => {
    const httpServer: Server = Reflect.apply(createServer, http, args);
    created.push(httpServer);
    return httpServer;
  };
  let starting;
  try {
    starting = server.start({
      transportType: 'httpStream',
      httpStream: {host: HOST, port, endpoint: MCP_ENDPOINT, sseEndpoint: null, stateless: true, enableJsonResponse: true},
    });
  } finally {
    http.createServer = createServer;
  }
  await starting;

  try {
    const [httpServer] = created;
    const address = httpServer?.address();
    const listeners = httpServer?.rawListeners('request');
    if (created.length !== 1 || !address || typeof address === 'string' || address.address !== HOST ||
        (port !== 0 && port !== address.port) || !listeners?.length) {
      throw new Error('Unable to wrap the fastmcp HTTP request listener');
    }
    const guarded = gate(address.port, (request, response) => {
      for (const listener of listeners) listener.call(httpServer, request, response);
    });
    httpServer.removeAllListeners('request');
    httpServer.on('request', guarded);
    return address.port;
  } catch (error) {
    await server.stop();
    throw error;
  }
}

export async function startArcMcpServer({
  userHome, config, token, loadRuntime, readCore, loadManagement = createManagementLoader(),
  now = Date.now,
  logFile = mcpPaths(userHome).logFile,
}: ServerOptions) {
  const {port, packageVersion} = config;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 0 || port > 65535 ||
      typeof packageVersion !== 'string' || !packageVersion || !token) {
    throw new Error('Invalid MCP server configuration or token');
  }

  const startedAt = now();
  const activity = createActivity({now});
  const responseContext = new AsyncLocalStorage<ServerResponse>();
  const log = (event: string) => writeLog(logFile, now, event);
  // Ports and token keep their start values; only enabled, homes, env and packageRoot follow the current config file.
  const readConfig = () => {
    const current = readMcpConfig(userHome).config;
    return current
      ? {...config, enabled: current.enabled, homes: current.homes, env: current.env && pickEnv(current.env), packageRoot: current.packageRoot}
      : config;
  };
  const handleTool = createToolHandler({readConfig, loadRuntime, readCore, userHome});
  const server = new FastMCP({name: 'arc', version: packageVersion, logger: silentLogger});
  let boundPort = port;
  let authDenials = 0;
  const handleManagement = createManagementHandler({
    readConfig, userHome, loadManagement, loadedRuntimeHash: handleTool.loadedRuntimeHash,
    serverState: () => {
      const {config: currentConfig} = readMcpConfig(userHome);
      return {
        pid: process.pid, startedAt: new Date(startedAt).toISOString(), port: boundPort,
        enabled: currentConfig?.enabled ?? config.enabled,
        registrations: selectStatusRegistrations(currentConfig?.registrations, config.registrations),
        recentErrors: activity.snapshot().recentErrors,
      };
    },
  });
  const batchSchema = statusBatchInputSchema();
  const batchGuide = {...batchSchema, properties: {
    ...batchSchema.properties,
    items: {
      ...batchSchema.properties.items, minItems: 1, maxItems: 20, items: INPUT_GUIDES.arc_status_batch,
      description: 'Each workflow and cwd pair must be unique.',
    },
  }};
  const registered = [
    ...TOOLS.map(tool => ({
      name: tool.name, description: tool.description, schema: toolInputSchema(tool), guide: toolGuideSchema(tool), handle: handleTool,
    })),
    {...STATUS_BATCH_TOOL, schema: batchSchema, guide: batchGuide, handle: handleTool},
    {...BATCH_TOOL, schema: batchInputSchema(), guide: batchGuideSchema(), handle: handleTool},
    ...MANAGEMENT_TOOLS.map(tool => ({
      name: tool.name, description: tool.description, schema: tool.inputSchema,
      guide: guideSchema(tool.inputSchema, tool.inputGuide), handle: handleManagement,
    })),
  ];

  server.getApp().get(STATUS_ENDPOINT, () => {
    const {config: currentConfig} = readMcpConfig(userHome);
    const enabled = currentConfig?.enabled ?? config.enabled;
    const registrations = selectStatusRegistrations(currentConfig?.registrations, config.registrations);
    return Response.json(
      statusPayload({config: {...config, port: boundPort, enabled, registrations}, startedAt, pid: process.pid, now, activity}),
      {headers: {'Cache-Control': 'no-store'}},
    );
  });

  for (const tool of registered) {
    server.addTool<ToolParams>({
      name: tool.name,
      description: tool.description,
      parameters: toolParameters(tool.schema, tool.guide),
      execute: async params => {
        const response = responseContext.getStore();
        const call = activity.begin(tool.name, params.platform);
        let kind: ErrorKind | null = null;
        function end(errorKind: ErrorKind | null) {
          response?.off('finish', finish);
          response?.off('close', disconnect);
          activity.end(call, {kind: errorKind});
        }
        function finish() { end(kind); }
        function disconnect() { end('client_disconnected'); }

        if (response?.destroyed && !response.writableFinished) disconnect();
        else {
          response?.once('finish', finish);
          response?.once('close', disconnect);
        }

        try {
          const {meta, ...result} = await tool.handle(tool.name, params);
          if (meta.serverError) {
            kind = 'server_error';
            log('server_error=' + meta.serverError);
          } else if (meta.exitCode === 1) {
            kind = 'runtime_error';
          }
          return result;
        } finally {
          if (!response || response.writableFinished) finish();
        }
      },
    });
  }

  boundPort = await startHttp(server, port, (actualPort, delegate) =>
    (request: IncomingMessage, response: ServerResponse) => {
      const result = checkRequest(request.headers, {token, port: actualPort});
      if (!result.ok) {
        log('auth_rejected count=' + ++authDenials);
        response.writeHead(result.status).end();
        return;
      }
      responseContext.run(response, () => delegate(request, response));
    });
  log('started');

  let closing: Promise<void> | undefined;
  return {
    port: boundPort,
    close() {
      closing ??= Promise.all([server.stop(), handleTool.close()]).then(() => log('stopped'));
      return closing;
    },
  };
}

async function main(userHome: string) {
  const {config} = readMcpConfig(userHome);
  const token = readToken(userHome);
  if (!config || !token) throw new Error('Missing MCP configuration or token');
  const server = await startArcMcpServer({userHome, config, token});
  const stop = () => void server.close().catch(() => { process.exitCode = 1; });
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const userHome = os.homedir();
  main(userHome).catch(() => {
    writeLog(mcpPaths(userHome).logFile, Date.now, 'start_failed');
    process.exitCode = 1;
  });
}
