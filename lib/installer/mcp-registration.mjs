import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {isDeepStrictEqual} from 'node:util';
import {openNoFollowSync} from '../safe-fs/native.mjs';
import {isArcUrl, mcpAuthorizationHeaders, removeCodexMcpServer, renderCodexMcpServer} from './global-config.mjs';

export {isArcUrl};

async function clientIsTooOld(mcp, run, env) {
  if (!mcp.minVersion) return false;
  const [file, ...args] = mcp.versionCommand;
  try {
    const {code, stdout} = await run(file, args, {env});
    if (code !== 0) return false;
    const version = /\b(\d+)\.(\d+)\.(\d+)(-[\w.-]+)?\b/.exec(stdout);
    if (!version) return false;
    const minimum = mcp.minVersion.split('.').map(Number);
    for (const [index, part] of version.slice(1, 4).entries()) {
      const difference = Number(part) - minimum[index];
      if (difference !== 0) return difference < 0;
    }
    return Boolean(version[4]);
  } catch {
    return false;
  }
}

const claudeAbsentLegacy = /^No MCP server found with name:\s*arc[.!]?\s*$/im;
const claudeAbsentCurrent = /^No MCP server named "arc"\.(?=[ \t]|$)/m;

async function editClaude({env, run, previous}, registration, entry) {
  async function mcp(command, args, options = {}) {
    try {
      return await run('claude', ['mcp', command, ...args], {env, ...options});
    } catch (error) {
      return {error};
    }
  }

  const lookup = await mcp('get', ['arc']);
  if (lookup.code === 0) {
    const serverUrl = /^[ \t]*URL:[ \t]*(\S+)[ \t]*\r?$/im.exec(lookup.stdout)?.[1];
    if (!isArcUrl(serverUrl) || previous?.state !== 'registered') return entry('user_entry');

    const removed = await mcp('remove', ['--scope', 'user', 'arc']);
    if (removed.code !== 0) return entry('failed', 'remove_failed');
  } else if (lookup.error?.code === 'ENOENT') {
    return entry('failed', 'client_not_found');
  } else {
    const output = [lookup.stdout, lookup.stderr].join('\n');
    if (!claudeAbsentLegacy.test(output) && !claudeAbsentCurrent.test(output)) {
      return entry('failed', 'lookup_failed');
    }
  }

  if (!registration) return entry('not_registered');
  const {url, token} = registration;
  const authorization = 'Bearer ' + token;
  const input = JSON.stringify({type: 'http', url, headers: {Authorization: authorization}});
  const added = await mcp('add-json', ['--scope', 'user', 'arc', '-'], {input});
  if (added.code === 0) return entry('registered');
  if (typeof added.code !== 'number') return entry('failed', 'add_failed');
  const fallback = await mcp('add', [
    '--scope', 'user', '--transport', 'http', 'arc', url, '--header', 'Authorization: ' + authorization,
  ]);
  return fallback.code === 0 ? entry('registered') : entry('failed', 'add_failed');
}

const jsonObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function editGemini(original, registration) {
  try {
    const config = original === null ? {} : JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(original));
    if (!jsonObject(config) || (Object.hasOwn(config, 'mcpServers') && !jsonObject(config.mcpServers))) {
      return {action: 'verify_failed'};
    }

    const servers = config.mcpServers;
    if (servers && Object.hasOwn(servers, 'arc')) {
      if (!isArcUrl(servers.arc?.httpUrl)) return {action: 'user_entry'};
    } else if (!registration) {
      return {action: 'unchanged'};
    }

    if (registration) {
      const {url, token} = registration;
      const current = servers?.arc;
      const headers = current?.headers;
      const authorization = 'Bearer ' + token;
      if (headers !== undefined && !jsonObject(headers)) return {action: 'verify_failed'};
      const wantedHeaders = mcpAuthorizationHeaders(headers, authorization);
      if (current?.httpUrl === url && isDeepStrictEqual(headers, wantedHeaders)) return {action: 'unchanged'};
      config.mcpServers ??= {};
      config.mcpServers.arc = {...current, httpUrl: url, headers: wantedHeaders};
    } else {
      delete servers.arc;
    }

    const content = Buffer.from(JSON.stringify(config, null, 2) + '\n');
    return isDeepStrictEqual(JSON.parse(content), config)
      ? {content, action: registration ? 'register' : 'remove'}
      : {action: 'verify_failed'};
  } catch {
    return {action: 'verify_failed'};
  }
}

function readConfig(io, filename) {
  let stat;
  try {
    stat = io.lstatSync(filename);
  } catch (error) {
    if (error.code === 'ENOENT') return {stat: null, content: null};
    throw error;
  }
  if (!stat.isFile()) throw new Error('MCP client configuration must be a regular file');
  return {stat, content: io.readFileSync(filename)};
}

function sameConfigFile(original, current) {
  return original?.dev === current?.dev && original?.ino === current?.ino && original?.mode === current?.mode;
}

function narrowConfigMode(io, filename, original, mode) {
  const {O_RDONLY, O_NONBLOCK} = fs.constants;
  const fd = openNoFollowSync(filename, O_RDONLY | O_NONBLOCK, undefined, {io});
  try {
    if (!sameConfigFile(original.stat, io.fstatSync(fd)) ||
        !isDeepStrictEqual(original.content, io.readFileSync(fd)) ||
        !sameConfigFile(original.stat, io.lstatSync(filename))) {
      return false;
    }
    io.fchmodSync(fd, mode);
    return true;
  } finally {
    io.closeSync(fd);
  }
}

function publishConfig(io, filename, original, content, mode) {
  const temporary = filename + '.arc-' + randomUUID() + '.tmp';
  const fd = io.openSync(temporary, 'wx', 0o600);
  try {
    try {
      io.writeFileSync(fd, content);
      if (mode !== undefined) io.fchmodSync(fd, mode);
      io.fsyncSync(fd);
    } finally {
      io.closeSync(fd);
    }
    const current = readConfig(io, filename);
    if (!sameConfigFile(original.stat, current.stat) || !isDeepStrictEqual(original.content, current.content)) {
      return false;
    }
    io.renameSync(temporary, filename);
    return true;
  } finally {
    io.rmSync(temporary, {force: true});
  }
}

function editFile(mcp, io, filename, registration, entry) {
  let original;
  try {
    original = readConfig(io, filename);
  } catch {
    return entry('failed', 'read_failed');
  }

  const edit = mcp.format === 'json' ? editGemini(original.content, registration)
    : registration ? renderCodexMcpServer(original.content, {...registration, header: mcp.headerKey})
    : removeCodexMcpServer(original.content);
  if (edit.action === 'user_entry') return entry('user_entry');
  if (edit.action === 'verify_failed' || edit.action === 'unsupported_layout') return entry('failed', edit.action);
  const result = entry(registration ? 'registered' : 'not_registered');

  const existingMode = original.stat ? original.stat.mode & 0o777 : undefined;
  const narrowedMode = registration && (existingMode & 0o044) ? existingMode & 0o600 : undefined;
  if (!edit.content && narrowedMode === undefined) return result;

  try {
    const updated = edit.content
      ? publishConfig(io, filename, original, edit.content, narrowedMode ?? existingMode)
      : narrowConfigMode(io, filename, original, narrowedMode);
    if (!updated) return entry('failed', 'config_changed');
  } catch {
    return entry('failed', 'write_failed');
  }
  if (narrowedMode !== undefined) result.narrowedMode = narrowedMode;
  return result;
}

async function updateRegistration(input, registration) {
  const {descriptor, home, userHome, env = {}, run, fs: io = fs} = input;
  const mcp = descriptor?.mcp;
  if (!mcp?.supported) return {state: 'unsupported', reason: mcp?.unsupportedReason ?? 'platform_unsupported'};
  if (!home) return {state: 'not_installed'};
  if (registration && await clientIsTooOld(mcp, run, env)) {
    return {state: 'unsupported', reason: 'client_version_unsupported'};
  }

  const filename = mcp.configFile({home, userHome, env});
  const entry = (state, reason) => ({
    state, method: mcp.method, path: filename, ...(reason ? {reason} : {}), updatedAt: new Date().toISOString(),
  });
  if (registration && (!isArcUrl(registration.url) || typeof registration.token !== 'string')) {
    return entry('failed', 'verify_failed');
  }

  if (mcp.method === 'cli') return editClaude({...input, env}, registration, entry);
  return editFile(mcp, io, filename, registration, entry);
}

export async function registerPlatform(input) {
  return updateRegistration(input, {url: input.url, token: input.token});
}

export async function unregisterPlatform(input) {
  return updateRegistration(input, null);
}
