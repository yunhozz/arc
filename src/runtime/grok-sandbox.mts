import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {EVENTS_MAX_BYTES} from './role-dispatch-policy.mjs';

type Identity={dev?:number;ino?:number};
type GrokProfile={path:string;sha256:string;dirCreated:boolean;directoryIdentity?:Identity;fileIdentity?:Identity};
type EventsBaseline={exists:boolean;dev?:number;ino?:number;size:number};
type EventsCurrent={exists:boolean;regular?:boolean;dev?:number;ino?:number;size?:number};

export const GROK_SANDBOX_RELATIVE = '.grok/sandbox.toml';
export const GROK_SANDBOX_DENY = Object.freeze([
  '.grok/sandbox.toml', '~/.grok/skills', '~/.grok/agents', '~/.grok/rules',
  '~/.grok/workflows', '~/.grok/plugins', '~/.grok/installed-plugins', '~/.grok/plugin-data',
  '~/.grok/personas', '~/.grok/memory', '~/.grok/memory-v2', '~/.grok/AGENTS.md',
  '~/.grok/statusline.sh', '~/.grok/lsp.json', '~/.grok/bin', '~/.grok/downloads',
  '~/.grok/bundled', '~/.grok/bundles', '~/.grok/settings.json', '~/.grok/pager.toml',
  '~/.grok/mcp_credentials.json', '~/.grok/worktrees', '~/.grok/workspaces', '~/.grok/daemon',
]);

const digest = (bytes:Uint8Array) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const scopeError = (message:string, cause?:unknown) => Object.assign(Error(message, {cause}), {reasonCode: 'permission_scope_unverified'});
const sameEntry = (first:Identity, second:Identity) => first.dev === second.dev && first.ino === second.ino;
const identityOf = ({dev, ino}:Identity) => ({dev, ino});
const sandboxEventsPath = (grokHome:string) => path.join(grokHome, 'sessions', 'sandbox-events.jsonl');

function parseConfigKeyPath(source:string) {
  const segment = /\s*(?:"([^"\\]*)"|'([^'\\]*)'|([\w-]+))\s*/y;
  const segments:string[] = [];
  for (;;) {
    const match = segment.exec(source);
    if (!match) return null;
    segments.push(match[1] ?? match[2] ?? match[3]);
    if (source[segment.lastIndex] !== '.') return {segments, rest: source.slice(segment.lastIndex)};
    segment.lastIndex += 1;
  }
}

function isGrokSandboxPath(segments:string[]) {
  return /^sandbox[\w-]*$/.test(segments[0]);
}

function isGrokSecurityPath(segments:string[]) {
  return segments.includes('permission_mode') || (segments[0] === 'compat' && segments[1] === 'claude')
    || isGrokSandboxPath(segments);
}

function arrayDepthAfterLine(value:string, depth:number) {
  let quote:string|null = null;
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (quote) {
      if (quote === '"' && char === '\\') i += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === '#') {
      break;
    } else if (char === '[') {
      depth += 1;
    } else if (char === ']') {
      depth -= 1;
      if (depth < 0) return null;
    }
  }
  return quote ? null : depth;
}

function decodeGrokConfig(bytes:Uint8Array) {
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch { return null; }
}

function projectGrokConfig(config:string|null, includesPath:(segments:string[])=>boolean) {
  if (config === null || config.includes('"""') || config.includes("'''")) return null;

  const lines:string[] = [];
  let table:string[] = [];
  let arrayDepth:number|null = 0, securityValue = false;
  for (const raw of config.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (arrayDepth > 0) {
      arrayDepth = arrayDepthAfterLine(line, arrayDepth);
      if (arrayDepth === null) return null;
      if (securityValue) lines.push(`${table.join('.')}\t${line}`);
      continue;
    }
    if (line.startsWith('[')) {
      const arrayTable = line.startsWith('[[');
      const header = parseConfigKeyPath(line.slice(arrayTable ? 2 : 1));
      const closing = arrayTable ? /^\]\]\s*(?:#.*)?$/ : /^\]\s*(?:#.*)?$/;
      if (!header || !closing.test(header.rest)) return null;
      table = header.segments;
      if (includesPath(table)) lines.push(`${table.join('.')}\t${line}`);
      continue;
    }
    const key = parseConfigKeyPath(line);
    if (!key || !key.rest.startsWith('=')) return null;
    arrayDepth = arrayDepthAfterLine(key.rest.slice(1), 0);
    if (arrayDepth === null) return null;
    securityValue = includesPath([...table, ...key.segments]);
    if (securityValue) lines.push(`${table.join('.')}\t${line}`);
  }
  return arrayDepth === 0 ? lines.join('\n') : null;
}

export function grokConfigSecurityProjection(bytes:Uint8Array) {
  return projectGrokConfig(decodeGrokConfig(bytes), isGrokSecurityPath);
}

function mentionsGrokSandboxPath(config:string) {
  for (const raw of config.split('\n')) {
    const line = raw.trimStart();
    if (line.startsWith('[')) {
      const arrayTable = line.startsWith('[[');
      const header = parseConfigKeyPath(line.slice(arrayTable ? 2 : 1));
      if (header?.rest.startsWith(arrayTable ? ']]' : ']') && isGrokSandboxPath(header.segments)) return true;
    }

    let previous:string|undefined;
    const tokens = line.matchAll(/"(?:\\.|[^"\\])*"|'[^']*'|[\w-]+|[^\s]/g);
    for (const token of tokens) {
      const [value] = token;
      if (value === '#') break;
      if (previous !== '.' && isGrokSandboxPath([value.replace(/^["']|["']$/g, '')])) {
        const key = parseConfigKeyPath(line.slice(token.index));
        if (key?.rest.startsWith('=')) return true;
      }
      previous = value;
    }
  }
  return false;
}

export function grokUserConfigWidensScope(bytes:Uint8Array) {
  const config = decodeGrokConfig(bytes);
  if (config === null || mentionsGrokSandboxPath(config)) return true;
  // Leave unchecked value syntax to Grok because configs without sandbox paths cannot introduce sandbox keys.
  const projection = projectGrokConfig(config, isGrokSandboxPath);
  return projection === null || projection.length > 0;
}

export function grokSandboxProfileName(dispatchId:unknown) {
  const prefix = typeof dispatchId === 'string' ? dispatchId.slice(0, 8) : '';
  return /^[0-9a-f]{8}$/.test(prefix) ? 'arc-bridge-' + prefix : null;
}

export function renderGrokSandboxProfile(name:unknown) {
  if (typeof name !== 'string' || !/^arc-bridge-[0-9a-f]{8}$/.test(name)) throw Error('Invalid Grok profile name');
  const deny = GROK_SANDBOX_DENY.map(entry => JSON.stringify(entry)).join(', ');
  return Buffer.from(`[profiles.${name}]\nextends = "workspace"\ndeny = [${deny}]\n`);
}

export function grokProfileCovered(allowedPaths:string[]) {
  return allowedPaths.some(entry => (entry.endsWith('/') ? GROK_SANDBOX_RELATIVE.startsWith(entry) : entry === GROK_SANDBOX_RELATIVE)
    || entry === '.grok' || entry.startsWith('.grok/'));
}

export function inspectGrokProfileSlot(worktree:string) {
  const file = path.join(worktree, GROK_SANDBOX_RELATIVE), directory = path.dirname(file);
  try {
    const parent = fs.lstatSync(directory, {throwIfNoEntry: false});
    if (parent && !parent.isDirectory()) throw Error('.grok is not a real directory');
    if (fs.lstatSync(file, {throwIfNoEntry: false})) throw Error('Sandbox profile slot is occupied');
  } catch (cause) {
    throw scopeError('Grok sandbox profile slot unavailable', cause);
  }
}

export function checkGrokHome({grokHome, userHome, childEnv}:{grokHome:unknown;userHome:string;childEnv?:NodeJS.ProcessEnv}) {
  if (typeof grokHome !== 'string' || childEnv?.GROK_HOME !== grokHome) return false;
  try {
    if (Object.hasOwn(childEnv, 'HOME') && fs.realpathSync(childEnv.HOME!) !== fs.realpathSync(userHome)) return false;
    return !fs.lstatSync(grokHome, {throwIfNoEntry: false})?.isSymbolicLink();
  } catch {
    return false;
  }
}

export function createGrokSandboxProfile({worktree, bytes}:{worktree:string;bytes:Buffer}) {
  const file = path.join(worktree, GROK_SANDBOX_RELATIVE), directory = path.dirname(file);
  const profile:GrokProfile = {path: file, sha256: digest(bytes), dirCreated: false};
  let fd:number|undefined;
  try {
    try {
      fs.mkdirSync(directory, 0o700);
      profile.dirCreated = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const parent = fs.lstatSync(directory);
    if (!parent.isDirectory()) throw Error('.grok is not a real directory');
    profile.directoryIdentity = identityOf(parent);
    // During creation, the parent .grok can become a symlink between its identity lstat and open.
    fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_NOFOLLOW, 0o444);
    try {
      const opened = fs.fstatSync(fd);
      if (!opened.isFile()) throw Error('Grok sandbox profile is not a regular file');
      profile.fileIdentity = identityOf(opened);
      checkProfileEntries(profile);
      fs.writeFileSync(fd, bytes);
      fs.fchmodSync(fd, 0o444);
    } finally {
      fs.closeSync(fd);
    }
    checkProfileEntries(profile);
    return profile;
  } catch (cause) {
    const error = scopeError('Grok sandbox profile creation failed', cause) as ReturnType<typeof scopeError>&{cleanup?:unknown};
    if (fd !== undefined) {
      const {removed, dirRemoved, violation} = profile.fileIdentity
        ? removeGrokSandboxProfile(profile)
        : {removed: false, dirRemoved: false, violation: true};
      error.cleanup = {path: file, retained: !removed, violation, dirRemoved};
    } else if (profile.dirCreated && profile.directoryIdentity) {
      try {
        checkProfileDirectory(profile);
        fs.rmdirSync(directory);
      } catch { /* retain a concurrently occupied or replaced directory */ }
    }
    throw error;
  }
}

function checkProfileDirectory({path: file, directoryIdentity}:GrokProfile) {
  const parent = fs.lstatSync(path.dirname(file));
  if (!parent.isDirectory() || !sameEntry(parent, directoryIdentity!)) throw Error('Grok sandbox directory changed');
}

function checkProfileEntries(profile:GrokProfile) {
  checkProfileDirectory(profile);
  const stat = fs.lstatSync(profile.path);
  if (!stat.isFile() || !sameEntry(stat, profile.fileIdentity!)) throw Error('Grok sandbox profile was replaced');
}

export function verifyGrokSandboxProfile(profile:GrokProfile) {
  const {path: file, sha256, fileIdentity} = profile;
  try {
    checkProfileEntries(profile);
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(fd);
      if (!opened.isFile() || !sameEntry(opened, fileIdentity!) || digest(fs.readFileSync(fd)) !== sha256) return false;
    } finally {
      fs.closeSync(fd);
    }
    checkProfileEntries(profile);
    return true;
  } catch {
    return false;
  }
}

export function removeGrokSandboxProfile(profile:GrokProfile) {
  const {path: file, dirCreated} = profile;
  const result = {removed: false, dirRemoved: false, violation: false};
  if (!verifyGrokSandboxProfile(profile)) return {...result, violation: true};
  try {
    // Node has no unlinkat, so a race remains between the final identity check and unlink.
    fs.unlinkSync(file);
    result.removed = true;
    if (dirCreated) {
      try {
        checkProfileDirectory(profile);
        fs.rmdirSync(path.dirname(file));
        result.dirRemoved = true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY') throw error;
      }
    }
  } catch {
    result.violation = true;
  }
  return result;
}

export function grokEventsBaseline(grokHome:string) {
  const stat = fs.lstatSync(sandboxEventsPath(grokHome), {throwIfNoEntry: false});
  if (!stat) return {exists: false, size: 0};
  if (!stat.isFile()) throw Error('Grok sandbox events are not a regular file');
  return {exists: true, dev: stat.dev, ino: stat.ino, size: stat.size};
}

const unapplied = (reason:string, candidates = 0) => ({ok: false, reason, candidates, applied: null});

function eventsFileIssue(baseline:EventsBaseline, current:EventsCurrent, maxBytes:number) {
  if (!current.exists) return baseline.exists ? 'rotated' : 'no_candidate';
  if (!current.regular) return 'not_regular';
  if (baseline.exists && !sameEntry(baseline, current)) return 'rotated';
  if (current.size! < baseline.size) return 'truncated';
  if (current.size! - baseline.size > maxBytes) return 'too_large';
  return null;
}

export function evaluateGrokProfileApplied({text, baseline, current, spawnAtMs, name, worktreeRealpath, maxBytes = EVENTS_MAX_BYTES}:{text:string;baseline:EventsBaseline;current:EventsCurrent;spawnAtMs:number;name:string;worktreeRealpath:string;maxBytes?:number}) {
  const issue = eventsFileIssue(baseline, current, maxBytes);
  if (issue) return unapplied(issue);

  const lines = text.split('\n');
  lines.pop(); // The last entry is empty or an unfinished append.
  let candidate = null, candidates = 0, invalidTimestamp = false;
  for (const line of lines) {
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    if (event?.event_type !== 'ProfileApplied' || event.profile !== name || event.workspace !== worktreeRealpath) continue;
    const timestamp = typeof event.timestamp === 'string' ? Date.parse(event.timestamp) : NaN;
    if (Number.isNaN(timestamp)) {
      invalidTimestamp = true;
      candidates++;
    } else if (timestamp >= spawnAtMs) {
      candidate = event;
      candidates++;
    }
  }
  if (invalidTimestamp) return unapplied('timestamp_invalid', candidates);
  if (!candidates) return unapplied('no_candidate');
  if (candidates > 1) return unapplied('multiple_candidates', candidates);
  if (candidate.enforced !== true) return unapplied('not_enforced', candidates);
  if (candidate.inherited === true) return unapplied('inherited', candidates);
  const expectedDeny = path.join(worktreeRealpath, GROK_SANDBOX_RELATIVE);
  if (!Array.isArray(candidate.deny_paths) || !candidate.deny_paths.includes(expectedDeny)) return unapplied('deny_missing', candidates);
  const applied = {timestamp: candidate.timestamp, enforced: true, inherited: false, denyOk: true};
  return {ok: true, reason: null, candidates, applied};
}

export function readGrokProfileApplied({grokHome, baseline, spawnAtMs, name, worktreeRealpath}:{grokHome:string;baseline:EventsBaseline;spawnAtMs:number;name:string;worktreeRealpath:string}) {
  const file = sandboxEventsPath(grokHome);
  try {
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    const current = stat ? {exists: true, regular: stat.isFile(), dev: stat.dev, ino: stat.ino, size: stat.size} : {exists: false};
    const issue = eventsFileIssue(baseline, current, EVENTS_MAX_BYTES);
    if (issue) return unapplied(issue);

    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const opened = fs.fstatSync(fd);
      if (!sameEntry(opened, stat!)) return unapplied('rotated');
      if (!opened.isFile()) return unapplied('not_regular');
      if (opened.size < stat!.size) return unapplied('truncated');

      const bytes = Buffer.alloc(stat!.size - baseline.size);
      let offset = 0;
      while (offset < bytes.length) {
        const read = fs.readSync(fd, bytes, offset, bytes.length - offset, baseline.size + offset);
        if (read === 0) return unapplied('truncated');
        offset += read;
      }
      return evaluateGrokProfileApplied({text: bytes.toString('utf8'), baseline, current, spawnAtMs, name, worktreeRealpath});
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    return unapplied((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ELOOP' ? 'rotated' : 'not_regular');
  }
}
