import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {descriptorOf, openRoot} from '../safe-fs/index.mjs';
import {openNoFollowSync} from '../safe-fs/native.mjs';
import {isPrivate} from '../safe-fs/private-dir.mjs';
import {
  isArcUrl, mcpAuthorizationHeaders, removeCodexMcpServer, removeCodexPairServer, renderCodexMcpServer, renderCodexPairServer,
} from './global-config.mjs';
import {addClaudeAllowRules, removeClaudeAllowRules} from './runtime-config.mjs';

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

// runCommand sets reasonCode only when Windows cannot resolve or start the command.
const resolutionReasons = {
  cli_not_found: 'client_not_found',
  cli_unsupported_launcher: 'client_unsupported_launcher',
  command_line_too_long: 'command_line_too_long',
};
const resolutionReason = result => resolutionReasons[result.error?.reasonCode];

function claudeClient({env, run}) {
  return async (command, args, options = {}) => {
    try {
      return await run('claude', ['mcp', command, ...args], {env, ...options});
    } catch (error) {
      return {error};
    }
  };
}

// Returns the printed entry, or `null` when there is none, or the reason the lookup failed.
async function lookupClaude(mcp, name) {
  const lookup = await mcp('get', [name]);
  if (lookup.code === 0) return {found: lookup.stdout};
  if (lookup.error?.code === 'ENOENT') return {reason: 'client_not_found'};
  if (resolutionReason(lookup)) return {reason: resolutionReason(lookup)};
  const output = [lookup.stdout, lookup.stderr].join('\n');
  const absent = new RegExp(`^No MCP server found with name:\\s*${name}[.!]?\\s*$`, 'im').test(output) ||
    new RegExp(`^No MCP server named "${name}"\\.(?=[ \\t]|$)`, 'm').test(output);
  return absent ? {found: null} : {reason: 'lookup_failed'};
}

async function editClaude({env, run, previous}, registration, entry) {
  const mcp = claudeClient({env, run});
  const {found, reason} = await lookupClaude(mcp, 'arc');
  if (reason) return entry('failed', reason);
  if (found !== null) {
    const serverUrl = /^[ \t]*URL:[ \t]*(\S+)[ \t]*\r?$/im.exec(found)?.[1];
    if (!isArcUrl(serverUrl) || previous?.state !== 'registered') return entry('user_entry');

    const removed = await mcp('remove', ['--scope', 'user', 'arc']);
    if (removed.code !== 0) return entry('failed', resolutionReason(removed) ?? 'remove_failed');
  }

  if (!registration) return entry('not_registered');
  const {url, token} = registration;
  const authorization = 'Bearer ' + token;
  const input = JSON.stringify({type: 'http', url, headers: {Authorization: authorization}});
  const added = await mcp('add-json', ['--scope', 'user', 'arc', '-'], {input});
  if (added.code === 0) return entry('registered');
  if (typeof added.code !== 'number') return entry('failed', resolutionReason(added) ?? 'add_failed');
  const fallback = await mcp('add', [
    '--scope', 'user', '--transport', 'http', 'arc', url, '--header', 'Authorization: ' + authorization,
  ]);
  return fallback.code === 0 ? entry('registered') : entry('failed', resolutionReason(fallback) ?? 'add_failed');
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

// win32 mode bits do not limit access, so privacy is judged and applied on the DACL through safe-fs handles.
const windowsPrivacy = {
  open(filename, {create = false} = {}) {
    // Parent links are followed as on POSIX; the file itself is never followed.
    const root = openRoot(fs.realpathSync.native(path.dirname(filename)));
    let handle;
    try {
      // A file created with mode 0600 is current-user-only before it has any content.
      handle = root.openFile(path.basename(filename), create ? {createExclusive: true, mode: 0o600} : {});
    } finally {
      root.close();
    }
    return {
      fd: descriptorOf(handle).fd,
      isPrivate: () => isPrivate(handle),
      restrict: mode => handle.chmod(mode),
      close: () => handle.close(),
    };
  },
};

function posixOpen(io, filename) {
  const {O_RDONLY, O_NONBLOCK} = fs.constants;
  const fd = openNoFollowSync(filename, O_RDONLY | O_NONBLOCK, undefined, {io});
  return {fd, restrict: mode => io.fchmodSync(fd, mode), close: () => io.closeSync(fd)};
}

function isPrivateFile(privacy, filename) {
  const file = privacy.open(filename);
  try {
    return file.isPrivate();
  } finally {
    file.close();
  }
}

function narrowConfigMode(io, filename, original, mode, privacy) {
  const file = privacy ? privacy.open(filename) : posixOpen(io, filename);
  try {
    if (!sameConfigFile(original.stat, io.fstatSync(file.fd)) ||
        !isDeepStrictEqual(original.content, io.readFileSync(file.fd)) ||
        !sameConfigFile(original.stat, io.lstatSync(filename))) {
      return false;
    }
    file.restrict(mode);
    return true;
  } finally {
    file.close();
  }
}

function publishConfig(io, filename, original, content, mode, privacy) {
  const temporary = filename + '.arc-' + randomUUID() + '.tmp';
  const file = privacy?.open(temporary, {create: true});
  const fd = file ? file.fd : io.openSync(temporary, 'wx', 0o600);
  try {
    try {
      io.writeFileSync(fd, content);
      if (mode !== undefined) io.fchmodSync(fd, mode);
      io.fsyncSync(fd);
    } finally {
      if (file) file.close();
      else io.closeSync(fd);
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

// `edit` maps the current bytes to the wanted ones. A file that holds the token is narrowed to its owner.
function editFile(io, filename, edit, {registering, secret = false}, entry, privacy) {
  let original;
  try {
    original = readConfig(io, filename);
  } catch {
    return entry('failed', 'read_failed');
  }

  const edited = edit(original.content);
  if (edited.action === 'user_entry') return entry('user_entry');
  if (edited.action === 'verify_failed' || edited.action === 'unsupported_layout') return entry('failed', edited.action);
  const result = entry(registering ? 'registered' : 'not_registered');

  const existingMode = original.stat ? original.stat.mode & 0o777 : undefined;
  let narrowedMode;
  if (secret && original.stat) {
    if (privacy) {
      try {
        if (!isPrivateFile(privacy, filename)) narrowedMode = 0o600;
      } catch {
        return entry('failed', 'read_failed');
      }
    } else if (existingMode & 0o044) {
      narrowedMode = existingMode & 0o600;
    }
  }
  if (!edited.content && narrowedMode === undefined) return result;

  try {
    // On win32 the mode only carries the read-only attribute, which narrowing keeps.
    const updated = edited.content
      ? publishConfig(io, filename, original, edited.content, privacy ? existingMode : narrowedMode ?? existingMode, privacy)
      : narrowConfigMode(io, filename, original,
        privacy ? (existingMode & 0o200 ? 0o600 : 0o400) : narrowedMode, privacy);
    if (!updated) return entry('failed', 'config_changed');
  } catch {
    return entry('failed', 'write_failed');
  }
  if (narrowedMode !== undefined) result.narrowedMode = narrowedMode;
  return result;
}

async function updateRegistration(input, registration) {
  const {descriptor, home, userHome, env = {}, run, fs: io = fs} = input;
  // input.platform names the client, so the host is passed separately.
  const {hostPlatform = process.platform, privacy = windowsPrivacy} = input;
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
  const edit = content => mcp.format === 'json' ? editGemini(content, registration)
    : registration ? renderCodexMcpServer(content, {...registration, header: mcp.headerKey})
    : removeCodexMcpServer(content);
  return editFile(io, filename, edit, {registering: Boolean(registration), secret: Boolean(registration)}, entry,
    hostPlatform === 'win32' ? privacy : null);
}

export async function registerPlatform(input) {
  return updateRegistration(input, {url: input.url, token: input.token});
}

export async function unregisterPlatform(input) {
  return updateRegistration(input, null);
}

const CLAUDE_PAIR_RULES = Object.freeze(['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);

async function editClaudePair({env, run, nodePath, pairEntry}, name, registering, entry) {
  const mcp = claudeClient({env, run});
  const {found, reason} = await lookupClaude(mcp, name);
  if (reason) return entry('failed', reason);
  if (found !== null) {
    const line = key => new RegExp(`^[ \\t]*${key}:(.*)$`, 'm').exec(found)?.[1].trim();
    if (line('Args') !== pairEntry) return entry('user_entry');
    if (registering && line('Command') === nodePath) return entry('registered');
    const removed = await mcp('remove', ['--scope', 'user', name]);
    if (removed.code !== 0) return entry('failed', resolutionReason(removed) ?? 'remove_failed');
  }
  if (!registering) return entry('not_registered');
  const input = JSON.stringify({type: 'stdio', command: nodePath, args: [pairEntry]});
  const added = await mcp('add-json', ['--scope', 'user', name, '-'], {input});
  if (added.code === 0) return entry('registered');
  if (/refused inside a Claude Code session/.test(added.stderr)) return entry('failed', 'inside_client_session');
  return entry('failed', resolutionReason(added) ?? 'add_failed');
}

// Edits only permissions.allow. The first registration adds ARC's rules. A removal deletes the recorded rules and
// records those that were still there; a registration after it puts back only them.
function editClaudeRules({home, fs: io = fs, previous}, registering) {
  const recorded = Array.isArray(previous?.permissions?.added) ? previous.permissions : undefined;
  const first = !recorded || recorded.state === 'failed' && !recorded.added.length;
  const removed = recorded?.state === 'removed';
  if (registering) {
    if (!first && !(removed && recorded.added.length)) return {permissions: {state: 'kept', added: recorded.added}};
  } else {
    if (first || removed) return {permissions: recorded};
    if (!recorded.added.length) return {permissions: {state: 'removed', added: []}};
  }
  let rules;
  const edit = content => {
    const edited = registering ? addClaudeAllowRules(content, first ? CLAUDE_PAIR_RULES : recorded.added)
      : removeClaudeAllowRules(content, recorded.added);
    rules = registering ? edited.added : edited.removed;
    return edited;
  };
  const {state} = editFile(io, path.join(home, 'settings.json'), edit, {registering}, state => ({state}), null);
  if (state !== 'failed') return {permissions: {state: registering ? 'added' : 'removed', added: rules}};
  // Rules that could not be put back keep their removal record for the next registration.
  return {permissions: registering && removed ? recorded : {state: 'failed', added: recorded?.added ?? []}, failed: true};
}

async function updatePairRegistration(input, registering) {
  const {descriptor, home, userHome, env = {}, nodePath, pairEntry, previous, fs: io = fs} = input;
  const {hostPlatform = process.platform} = input;
  const mcp = descriptor?.mcp;
  if (!mcp?.pair?.supported || hostPlatform === 'win32') return {state: 'unsupported', reason: 'platform_unsupported'};
  if (!home) return {state: 'not_installed'};
  const filename = mcp.configFile({home, userHome, env});
  const entry = (state, reason) => ({
    state, method: mcp.method, path: filename, ...(reason ? {reason} : {}), updatedAt: new Date().toISOString(),
  });

  if (mcp.method !== 'cli') {
    let approvalAdded = false;
    let approvalMode = previous?.approvalMode;
    const args = [pairEntry];
    const edit = content => {
      const removal = removeCodexPairServer(content, {args});
      if (!registering) {
        if (removal.action === 'remove') approvalMode = removal.approvalMode;
        return removal;
      }
      const edited = renderCodexPairServer(content, {command: nodePath, args, approvalMode});
      // Nothing to remove before this edit: it creates the entry and its approval mode.
      approvalAdded = removal.action === 'unchanged' && [undefined, 'approve'].includes(approvalMode);
      return edited;
    };
    const result = editFile(io, filename, edit, {registering}, entry, null);
    if (result.state === 'registered') return approvalAdded ? {...result, approvalAdded} : result;
    return approvalMode === undefined ? result : {...result, approvalMode};
  }

  const result = await editClaudePair({...input, env}, mcp.pair.name, registering, entry);
  const {permissions, failed} = registering && result.state !== 'registered' ? {permissions: previous?.permissions}
    : editClaudeRules({home, fs: io, previous}, registering);
  if (!permissions) return result;
  if (!registering && failed && result.state !== 'failed') {
    return {...entry('failed', 'permissions_failed'), permissions};
  }
  return {...result, permissions};
}

export async function registerPairServer(input) {
  return updatePairRegistration(input, true);
}

export async function unregisterPairServer(input) {
  return updatePairRegistration(input, false);
}
