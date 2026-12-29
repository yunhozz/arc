import {randomBytes, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {ensurePrivateDirectory, writePrivateFileAtomic} from '../../lib/safe-fs/private-dir.mjs';

export const PLATFORMS = Object.freeze(['claude', 'codex', 'gemini', 'grok'] as const);
export const DEFAULT_PORT = 51790;
export const PORT_CANDIDATES = Object.freeze(Array.from({length: 10}, (_, index) => DEFAULT_PORT + index));
export const ARC_URL_PATTERN = /^http:\/\/127\.0\.0\.1:5179[0-9]\/mcp$/;
export const ENV_WHITELIST = Object.freeze([
  'PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TMPDIR', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR',
  'GEMINI_CLI_HOME', 'GROK_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'all_proxy',
  'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'AWS_REGION', 'AWS_PROFILE',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT',
  'GOOGLE_CLOUD_LOCATION', 'GOOGLE_GENAI_USE_VERTEXAI', 'GOOGLE_APPLICATION_CREDENTIALS', 'XAI_API_KEY',
  'JAVA_HOME', 'GRADLE_USER_HOME', 'CARGO_HOME', 'NUGET_PACKAGES', 'COREPACK_HOME', 'DENO_DIR',
  'POETRY_VIRTUALENVS_PATH', 'RUSTUP_HOME', 'DOTNET_ROOT', 'ANDROID_HOME', 'ANDROID_SDK_ROOT',
]);

export const WIN32_ENV_WHITELIST = Object.freeze([
  'SystemRoot', 'SystemDrive', 'windir', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PATHEXT', 'ComSpec', 'TEMP', 'TMP',
  'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData',
]);

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export type Platform = typeof PLATFORMS[number];

export interface PairRegistration {
  state: 'registered' | 'not_registered' | 'not_installed' | 'unsupported' | 'user_entry' | 'failed';
  method?: string;
  path?: string;
  reason?: string;
  permissions?: {state: 'added' | 'kept' | 'failed' | 'removed'; added: string[]};
  /** Codex only: the approval mode of the entry that ARC removed, or null when it had none. */
  approvalMode?: string | null;
  updatedAt?: string;
}

export interface McpConfig {
  schema: 1;
  enabled: boolean;
  homes?: Partial<Record<Platform, string>>;
  env?: Record<string, string>;
  packageRoot?: string;
  pairRegistrations?: Partial<Record<Platform, PairRegistration>>;
  pairRemovalTargets?: Partial<Record<Platform, {
    home: string;
    env: Record<string, string>;
    /** Set by a platform or full removal: the next installation counts as the first one. */
    uninstalled?: true;
  }>>;
  [key: string]: unknown;
}

type ConfigReadResult = {config: McpConfig; problem: null}
  | {config: null; problem: 'missing' | 'invalid'};

export function mcpPaths(userHome: string) {
  const root = path.join(userHome, '.arc', 'mcp');
  const serverDir = path.join(root, 'server');
  const logsDir = path.join(root, 'logs');
  return {
    root,
    configFile: path.join(root, 'config.json'),
    tokenFile: path.join(root, 'token'),
    serverDir,
    entry: path.join(serverDir, 'lib', 'mcp', 'server.mjs'),
    pairEntry: path.join(serverDir, 'lib', 'mcp', 'pair-server.mjs'),
    logsDir,
    logFile: path.join(logsDir, 'server.log'),
  };
}

export function runtimeCorePaths(userHome: string) {
  const root = path.join(userHome, '.arc', 'runtime');
  return {
    root,
    manifest: path.join(root, 'core.json'),
    command: path.join(root, 'command.mjs'),
    pairService: path.join(root, 'pair-service.mjs'),
  };
}

export function pickEnv(env: Record<string, unknown>, platform: string = process.platform) {
  // Windows names are case-insensitive: compare upper-cased and keep the first spelling found.
  const fold = platform === 'win32' ? (name: string) => name.toUpperCase() : (name: string) => name;
  const names = (platform === 'win32' ? [...ENV_WHITELIST, ...WIN32_ENV_WHITELIST] : ENV_WHITELIST).map(fold);
  const seen = new Set<string>();
  const picked: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value.length === 0) continue;
    const name = fold(key);
    if (!names.includes(name) || seen.has(name)) continue;
    seen.add(name);
    picked[key] = value;
  }
  return picked;
}

export function createToken() {
  return randomBytes(32).toString('base64url');
}

export function readMcpConfig(userHome: string): ConfigReadResult {
  try {
    const config = JSON.parse(fs.readFileSync(mcpPaths(userHome).configFile, 'utf8')) as McpConfig | null;
    if (config?.schema === 1 && typeof config.enabled === 'boolean') return {config, problem: null};
    return {config: null, problem: 'invalid'};
  } catch (error) {
    return {config: null, problem: (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid'};
  }
}

function writePrivateFile(root: string, filename: string, content: string) {
  if (process.platform === 'win32') {
    for (const directory of [path.dirname(root), root]) ensurePrivateDirectory(directory);
    writePrivateFileAtomic(root, path.basename(filename), Buffer.from(content));
    return;
  }
  for (const directory of [path.dirname(root), root]) {
    fs.mkdirSync(directory, {recursive: true, mode: 0o700});
    fs.chmodSync(directory, 0o700);
  }
  const temporary = path.join(root, `.${path.basename(filename)}.${randomUUID()}.tmp`);
  const fd = fs.openSync(temporary, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, content, 'utf8');
      fs.fchmodSync(fd, 0o600);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, filename);
  } catch (error) {
    fs.rmSync(temporary, {force: true});
    throw error;
  }
}

export function writeMcpConfig(userHome: string, config: McpConfig) {
  const {root, configFile} = mcpPaths(userHome);
  writePrivateFile(root, configFile, JSON.stringify(config, null, 2) + '\n');
}

export function readToken(userHome: string) {
  try {
    const token = fs.readFileSync(mcpPaths(userHome).tokenFile, 'utf8');
    return TOKEN_PATTERN.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function writeToken(userHome: string, token: string) {
  const {root, tokenFile} = mcpPaths(userHome);
  writePrivateFile(root, tokenFile, token);
}

export function arcUrl(port: number) {
  return `http://127.0.0.1:${port}/mcp`;
}
