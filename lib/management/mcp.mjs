import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  arcUrl, createToken, DEFAULT_PORT, mcpPaths, pickEnv, PLATFORMS, PORT_CANDIDATES,
  readMcpConfig, readToken, writeMcpConfig, writeToken,
} from '../mcp/config.mjs';
import {choosePort, createServiceManager, serviceLayout, waitForHealth} from '../installer/mcp-service.mjs';
import {registerPairServer, registerPlatform, unregisterPairServer, unregisterPlatform} from '../installer/mcp-registration.mjs';
import {resolveTargets} from '../installer/targets.mjs';
import {installerRegistryOf, platformLabel} from '../platforms/index.mjs';
import {checkWindowsCommandLine, resolveCommand} from '../runtime/local-cli.mjs';
import {openNoFollowSync} from '../safe-fs/native.mjs';
import {openRoot} from '../safe-fs/index.mjs';
import {ensurePrivateDirectory} from '../safe-fs/private-dir.mjs';
import {withManagementLock} from './lock.mjs';

export function runCommand(file, args, {
  env, timeout = 10000, input, platform = process.platform, resolve = resolveCommand, exec = execFile,
}) {
  return new Promise((fulfill, reject) => {
    if (platform === 'win32') {
      if (!path.win32.isAbsolute(file) || path.win32.parse(file).root.length === 1) {
        const command = resolve(file, {env: env ?? process.env, platform});
        if (command.reason) {
          const error = Object.assign(new Error(`${file}: ${command.reason}`), {reasonCode: command.reason});
          if (command.reason === 'cli_not_found') error.code = 'ENOENT';
          reject(error);
          return;
        }
        file = command.file;
        args = [...command.prefixArgs, ...args];
      }
      const tooLong = checkWindowsCommandLine(file, args, platform);
      if (tooLong) {
        reject(Object.assign(new Error(`${file}: ${tooLong.reason}`), {reasonCode: tooLong.reason}));
        return;
      }
    }
    let stdinError;
    const child = exec(file, args, {env, timeout}, (error, stdout, stderr) => {
      if (error && typeof error.code !== 'number') reject(error);
      else if (!error && stdinError) reject(stdinError);
      else fulfill({code: error?.code ?? 0, stdout, stderr});
    });
    if (input !== undefined && child.stdin) {
      child.stdin.once('error', error => { stdinError = error; });
      child.stdin.end(input);
    }
  });
}

function listenable(port) {
  return new Promise(resolve => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => server.close(() => resolve(true)));
  });
}

function installedHomes(context) {
  const {targets, unresolved} = resolveTargets(context);
  const registry = installerRegistryOf(context);
  const unsafe = unresolved.find(({platform}) => registry.getPlatform(platform).runtime.capabilities.install.state === 'verified');
  if (unsafe) throw unsafe.error;
  const homes = {};
  for (const [id, {home}] of Object.entries(targets)) {
    const marker = fs.lstatSync(path.join(home, 'skills/arc/SKILL.md'), {throwIfNoEntry: false});
    if (marker?.isFile()) homes[id] = home;
  }
  return homes;
}

function checkPrivateDirectories(root, create = false) {
  for (const directory of [path.dirname(root), root]) {
    const stat = fs.lstatSync(directory, {throwIfNoEntry: false});
    if (stat && !stat.isDirectory()) throw Error('MCP path must be a directory: ' + directory);
    if (!create) continue;
    if (process.platform === 'win32') ensurePrivateDirectory(directory);
    else {
      if (!stat) fs.mkdirSync(directory, {mode: 0o700});
      fs.chmodSync(directory, 0o700);
    }
  }
}

function copyFailure(message, filePath, cause) {
  return Object.assign(Error(message, cause ? {cause} : undefined), {code: 'ARC_SERVER_COPY', path: filePath});
}

// Runs a step and reports any failure as a server copy failure at `filePath`.
function guardCopy(filePath, step) {
  try {
    return step();
  } catch (error) {
    throw error?.code === 'ARC_SERVER_COPY' ? error : copyFailure('MCP server copy failed: ' + filePath, filePath, error);
  }
}

// Reads one regular file below the package root, refusing links in any path segment.
function readSourceFile(packageRoot, relative) {
  let current = packageRoot;
  const segments = relative.split('/');
  segments.forEach((segment, index) => {
    current = path.join(current, segment);
    const stat = guardCopy(current, () => fs.lstatSync(current));
    const last = index === segments.length - 1;
    if (last ? !stat.isFile() : !stat.isDirectory()) throw copyFailure('Unsafe package source: ' + current, current);
  });
  return guardCopy(current, () => {
    const fd = openNoFollowSync(current, fs.constants.O_RDONLY);
    try {
      return fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  });
}

const sha256Of = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Maps each relative path to copy onto its SHA-256, or null when the manifest has no hash for it.
function listServerFiles(packageRoot) {
  const manifestPath = path.join(packageRoot, 'MANIFEST.sha256');
  const bytes = readSourceFile(packageRoot, 'MANIFEST.sha256');
  const files = new Map();
  for (const line of bytes.toString('utf8').split(/\r?\n/)) {
    if (line === '') continue;
    const match = /^([a-fA-F0-9]{64})  (.+)$/.exec(line);
    const name = match?.[2];
    if (!name || name === 'MANIFEST.sha256' || path.isAbsolute(name) || name.includes('\\') || name.includes('\0') ||
      name.split('/').some(segment => segment === '' || segment === '.' || segment === '..') || files.has(name)) {
      throw copyFailure('Invalid MANIFEST.sha256 entry', manifestPath);
    }
    files.set(name, match[1].toLowerCase());
  }
  files.set('MANIFEST.sha256', sha256Of(bytes));
  for (const {payloadPrefix} of installerRegistryOf().byAnchorOrder()) {
    const models = `${payloadPrefix}/skill/models.toml`;
    if (!files.has(models)) files.set(models, null);
  }
  return files;
}

// Old `server.tmp-*` and `server.previous-*` folders next to the server copy. Links and files are never listed.
// `unknown` holds entries that could not be inspected; they are neither listed nor removed.
function inspectServerCopies(serverDir) {
  const parent = path.dirname(serverDir);
  const base = path.basename(serverDir);
  const entries = [];
  const unknown = [];
  let names;
  try {
    names = fs.readdirSync(parent);
  } catch {
    return {entries, unknown};
  }
  for (const name of names) {
    if (!name.startsWith(base + '.tmp-') && !name.startsWith(base + '.previous-')) continue;
    const entry = path.join(parent, name);
    try {
      if (fs.lstatSync(entry, {throwIfNoEntry: false})?.isDirectory()) entries.push(entry);
    } catch {
      unknown.push(entry);
    }
  }
  return {entries, unknown};
}

const serverCopyLeftovers = serverDir => inspectServerCopies(serverDir).entries;

const realDirectory = entry => fs.lstatSync(entry, {throwIfNoEntry: false})?.isDirectory() === true;

// Puts the newest previous copy back when an interrupted swap left no server copy. Never throws.
function recoverServer(serverDir) {
  try {
    if (fs.lstatSync(serverDir, {throwIfNoEntry: false})) return;
    const candidates = serverCopyLeftovers(serverDir)
      .filter(entry => entry.startsWith(serverDir + '.previous-') && realDirectory(path.join(entry, 'server')))
      .map(entry => ({entry, mtimeMs: fs.lstatSync(entry).mtimeMs}))
      .sort((left, right) => right.mtimeMs - left.mtimeMs);
    if (candidates.length) fs.renameSync(path.join(candidates[0].entry, 'server'), serverDir);
  } catch {
    // The next ensure retries; the previous copy stays where it is.
  }
}

// Removes the leftover folders and returns the paths that could not be removed. Never throws.
function removeServerCopies(serverDir) {
  const {entries: leftovers, unknown} = inspectServerCopies(serverDir);
  let missing;
  try {
    missing = !fs.lstatSync(serverDir, {throwIfNoEntry: false});
  } catch {
    // Without knowing whether the server copy exists, remove nothing.
    return [...leftovers, ...unknown];
  }
  const failed = [];
  for (const entry of leftovers) {
    try {
      // Without a server copy, keep any previous copy: it is the only one left, even when it is a link or a file.
      // A copy that cannot be inspected is kept and reported.
      if (missing && fs.lstatSync(path.join(entry, 'server'), {throwIfNoEntry: false})) continue;
      fs.rmSync(entry, {recursive: true});
    } catch {
      failed.push(entry);
    }
  }
  return [...failed, ...unknown];
}

function copyServer(packageRoot, serverDir) {
  recoverServer(serverDir);
  removeServerCopies(serverDir);
  const stage = serverDir + '.tmp-' + process.pid;
  let version;
  let failure;
  try {
    version = stageAndSwap(packageRoot, serverDir, stage);
  } catch (error) {
    failure = error;
  }
  const leftovers = removeServerCopies(serverDir);
  if (failure) throw Object.assign(failure, {leftovers});
  return {version, leftovers};
}

function stageAndSwap(packageRoot, serverDir, stage) {
  const files = listServerFiles(packageRoot);
  guardCopy(stage, () => {
    if (process.platform !== 'win32') return fs.mkdirSync(stage, {mode: 0o700});
    // Fails on an existing folder and creates it current-user-only. The copied files inherit this DACL,
    // and the rename to the server folder keeps it.
    const parent = openRoot(path.dirname(stage));
    try { parent.mkdir(path.basename(stage), 0o700); } finally { parent.close(); }
  });
  for (const [name, hash] of files) {
    const bytes = readSourceFile(packageRoot, name);
    if (hash !== null && sha256Of(bytes) !== hash) {
      throw copyFailure('Package file does not match MANIFEST.sha256: ' + name, path.join(packageRoot, name));
    }
    const target = path.join(stage, name);
    guardCopy(target, () => {
      fs.mkdirSync(path.dirname(target), {recursive: true, mode: 0o700});
      fs.writeFileSync(target, bytes, {flag: 'wx', mode: 0o600});
    });
  }
  const manifestPath = path.join(packageRoot, 'package.json');
  const version = guardCopy(manifestPath, () => JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8')).version);
  if (typeof version !== 'string' || !version.trim()) throw copyFailure('Missing ARC package version', manifestPath);
  for (const name of ['lib/mcp/server.mjs', 'lib/mcp/pair-server.mjs']) {
    guardCopy(path.join(packageRoot, name), () => fs.accessSync(path.join(stage, name)));
  }

  guardCopy(serverDir, () => {
    let previous;
    if (fs.lstatSync(serverDir, {throwIfNoEntry: false})) {
      previous = path.join(fs.mkdtempSync(serverDir + '.previous-'), 'server');
      fs.renameSync(serverDir, previous);
    }
    try {
      fs.renameSync(stage, serverDir);
    } catch (error) {
      if (previous) {
        try {
          fs.renameSync(previous, serverDir);
        } catch (restoreError) {
          // Keep the old copy where it is; the next ensure recovers it.
          throw copyFailure('MCP server copy could not be restored: ' + previous, previous, restoreError);
        }
      }
      throw error;
    }
  });
  return version;
}

const registrationStates = new Set([
  'registered', 'not_registered', 'not_installed', 'unsupported', 'user_entry', 'failed',
]);

function hasPendingRemoval({registrations, pairRemovalTargets}) {
  return PLATFORMS.some(id => registrations[id].pendingRemoval) || Object.keys(pairRemovalTargets).length > 0;
}

// An arc-pair registration failure adds a row and never changes the status.
function pairRows({registry, pairRegistrations}, enabled) {
  const rows = [];
  for (const id of PLATFORMS) {
    const entry = pairRegistrations[id];
    const label = 'MCP: ' + platformLabel(id, registry) + ' arc-pair ';
    if (entry?.state === 'failed') {
      rows.push(label + 'failed (' + entry.reason + ')' + (entry.reason === 'inside_client_session'
        ? ' — run the ARC install again from a terminal outside the Claude Code session' : ''));
    }
    if (enabled && entry?.state === 'user_entry') rows.push(label + 'not registered (user entry preserved)');
  }
  return rows;
}

// Tells the user which permission this registration changed. Nothing changed gives no row.
function pairNotice(label, {state, permissions}, approvalAdded) {
  if (state !== 'registered') return [];
  const registered = 'MCP: ' + label + ' arc-pair registered';
  if (approvalAdded) return [registered + '; pair_send and pair_wait run without an approval prompt'];
  if (['failed', 'removed'].includes(permissions?.state)) {
    return [registered + '; permissions.allow not changed (settings.json cannot be read or updated)'];
  }
  if (permissions?.state !== 'added') return [];
  const tools = permissions.added.map(rule => rule.split('__').at(-1)).join(' and ');
  return [registered + (tools ? '; ' + tools + ' added to permissions.allow' : '')];
}

function lifecycleResult(context, enabled, state, failure) {
  const {registrations} = state;
  const registry = installerRegistryOf(context);
  const platformRows = [];
  for (const id of PLATFORMS) {
    const entry = registrations[id];
    const label = platformLabel(id, registry);
    if (entry.state === 'failed') platformRows.push('MCP: ' + label + ' failed (' + entry.reason + ')');
    if (enabled && entry.state === 'user_entry') {
      platformRows.push('MCP: ' + label + ' not registered (user entry preserved)');
    }
  }
  platformRows.push(...pairRows(state, enabled));
  const registrationFailed = PLATFORMS.some(id => registrations[id].state === 'failed');
  const removalFailed = hasPendingRemoval(state);
  if (removalFailed && !failure) failure = {reason: 'unregister_failed'};
  const status = failure || registrationFailed ? 'failed' : 'ok';
  if (!failure) return {status, ...(registrationFailed ? {reason: 'registration_failed'} : {}), registrations, rows: platformRows};
  const detail = failure.command?.length
    ? failure.command.join(' ') + ' exit ' + (failure.exitCode ?? 'unknown') + ' ' + failure.path
    : failure.path;
  const row = 'MCP: failed (' + failure.reason + ')' + (detail ? ' — ' + detail : '');
  const rows = [row];
  if (failure.reason === 'access_denied') {
    rows.push('MCP: stopping the running server needs administrator rights. ' +
      'Try again from an administrator terminal, or sign out, sign in and try again.');
  }
  if (removalFailed && failure.reason !== 'unregister_failed') rows.push('MCP: failed (unregister_failed)');
  rows.push(...platformRows);
  return {status, reason: failure.reason, registrations, rows};
}

function skipped(reason) {
  return {status: 'skipped', reason, registrations: {}, rows: ['MCP: skipped (' + reason + ')']};
}

function busyFailure(error) {
  const reason = 'management_busy';
  const {holder, pid} = error.lock ?? {};
  const known = [holder === undefined ? '' : 'holder ' + holder, pid === undefined ? '' : 'pid ' + pid].filter(Boolean).join(', ');
  const detail = known || (error.lockPath ? 'lock file ' + error.lockPath : '');
  return {
    status: 'failed', reason, registrations: {}, ...(holder === undefined ? {} : {holder}), ...(pid === undefined ? {} : {pid}),
    ...(error.lockPath ? {lockPath: error.lockPath} : {}),
    rows: ['MCP: failed (' + reason + ')' + (detail ? ' — ' + detail : '')],
  };
}

const launcherRows = launchers => launchers.map(entry => 'MCP: old launcher not removed — ' + entry);

const leftoverRows = leftovers => leftovers.map(entry => 'MCP: old server copy not removed — ' + entry);

function unexpectedFailure(error) {
  if (error?.code === 'ARC_MANAGEMENT_BUSY') return busyFailure(error);
  const reason = error?.code === 'ARC_SERVER_COPY' ? 'server_copy_failed' : 'mcp_step_failed';
  const detail = error?.path ? ' — ' + error.path : '';
  const leftovers = Array.isArray(error?.leftovers) ? error.leftovers : [];
  return {status: 'failed', reason, registrations: {}, rows: ['MCP: failed (' + reason + ')' + detail, ...leftoverRows(leftovers)]};
}

export function createMcpStep({
  run, platform = process.platform, uid = process.getuid?.(), fetchImpl = fetch, now = () => new Date(),
  isListenable = listenable, packageRoot, serviceOptions,
} = {}) {
  const command = run ?? runCommand;

  function contextState(context) {
    const {userHome} = context;
    const paths = mcpPaths(userHome);
    checkPrivateDirectories(paths.root);
    const config = readMcpConfig(userHome).config;
    const runtimeEnv = context.env ?? process.env;
    const env = pickEnv(runtimeEnv, platform);
    const layout = serviceLayout({platform, userHome, env});
    const serviceEnv = {...env};
    if (layout.kind === 'systemd') {
      for (const key of ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS']) {
        const value = runtimeEnv[key];
        if (typeof value === 'string' && value.length > 0) serviceEnv[key] = value;
      }
    }
    const homes = installedHomes(context);
    const registry = installerRegistryOf(context);
    const registrations = Object.fromEntries(PLATFORMS.map(id => {
      const descriptor = registry.getPlatform(id)?.mcp;
      if (!descriptor?.supported) {
        return [id, {state: 'unsupported', reason: descriptor?.unsupportedReason ?? 'platform_unsupported'}];
      }
      const previous = config?.registrations?.[id];
      const applicable = homes[id] || ['failed', 'user_entry'].includes(previous?.state);
      const saved = applicable && registrationStates.has(previous?.state) ? previous : null;
      return [id, saved ?? {state: homes[id] ? 'not_registered' : 'not_installed'}];
    }));
    const pairRegistrations = Object.fromEntries(PLATFORMS.map(id => [id, config?.pairRegistrations?.[id]])
      .filter(([, entry]) => registrationStates.has(entry?.state)));
    let lastCommand;
    const service = createServiceManager({...serviceOptions, platform, uid, userHome, env: serviceEnv, async run(file, args, options) {
      const result = await command(file, args, options);
      lastCommand = {command: [file, ...args], exitCode: result.code, path: layout.unitPath};
      return result;
    }});
    return {paths, config, env, homes, registry, registrations, service, layout,
      removalTargets: {...config?.removalTargets},
      pairRegistrations, pairRemovalTargets: {...config?.pairRemovalTargets},
      // Claude refuses some commands inside its own session. Pass its marker on, so that it can still see the session.
      sessionEnv: runtimeEnv.CLAUDECODE ? {CLAUDECODE: runtimeEnv.CLAUDECODE} : {},
      lastCommand: () => lastCommand};
  }

  function save(context, config, state) {
    const filled = value => Object.keys(value).length ? value : undefined;
    writeMcpConfig(context.userHome, {...config,
      removalTargets: filled(state.removalTargets),
      pairRegistrations: filled(state.pairRegistrations),
      pairRemovalTargets: filled(state.pairRemovalTargets),
      updatedAt: now().toISOString()});
  }

  async function updateRegistration(context, state, id, {
    home, registration, env = state.env, previous = state.config?.registrations?.[id],
  }) {
    const update = registration ? registerPlatform : unregisterPlatform;
    const {narrowedMode, ...result} = await update({
      platform: id, descriptor: state.registry.getPlatform(id), home, userHome: context.userHome,
      env, run: command, previous, ...registration,
    });
    if (result.updatedAt) result.updatedAt = now().toISOString();
    state.registrations[id] = result;
    return narrowedMode;
  }

  async function updatePair(context, state, id, {home, env, nodePath}) {
    const update = nodePath ? registerPairServer : unregisterPairServer;
    const {approvalAdded, ...result} = await update({
      platform: id, descriptor: state.registry.getPlatform(id), home, userHome: context.userHome,
      env: {...env, ...state.sessionEnv}, run: command, nodePath, pairEntry: state.paths.pairEntry,
      previous: state.pairRegistrations[id], hostPlatform: platform,
    });
    if (result.updatedAt) result.updatedAt = now().toISOString();
    state.pairRegistrations[id] = result;
    return pairNotice(platformLabel(id, state.registry), result, approvalAdded);
  }

  // Runs after the arc registrations, only where arc is registered. Returns the notice rows.
  async function registerPairs(context, state, nodePath) {
    const rows = [];
    for (const [id, home] of Object.entries(state.homes)) {
      if (state.registrations[id].state !== 'registered' || state.pairRemovalTargets[id]) continue;
      rows.push(...await updatePair(context, state, id, {home, env: state.env, nodePath}));
    }
    return rows;
  }

  // `uninstalling` marks a platform or full removal. Off keeps the record of the user's permission choices for On.
  async function unregisterPair(context, state, id, uninstalling = false) {
    const target = state.pairRemovalTargets[id];
    const uninstalled = uninstalling || target?.uninstalled === true;
    const fallback = uninstalling && state.registry.getPlatform(id)?.mcp?.method === 'file'
      ? resolveTargets(context).targets[id]?.home : undefined;
    const home = target?.home ?? state.config?.homes?.[id] ?? state.homes[id] ?? fallback;
    if (!home) return;
    const env = target?.env ?? state.config?.env ?? state.env;
    await updatePair(context, state, id, {home, env});
    const result = state.pairRegistrations[id];
    if (result.state === 'failed') {
      state.pairRegistrations[id] = {...result, reason: 'unregister_failed'};
      state.pairRemovalTargets[id] = {home, env, ...(uninstalled ? {uninstalled} : {})};
      return;
    }
    delete state.pairRemovalTargets[id];
    if (uninstalled) {
      delete result.permissions;
      delete result.approvalMode;
    }
    if (!state.homes[id] && result.state === 'not_registered') state.pairRegistrations[id] = {state: 'not_installed'};
  }

  async function retryRemovals(context, state) {
    for (const id of PLATFORMS) {
      if (state.registrations[id].pendingRemoval) await unregister(context, state, id);
      if (state.pairRemovalTargets[id]) await unregisterPair(context, state, id);
    }
  }

  function ownServer(port, token) {
    return token && PORT_CANDIDATES.includes(port)
      ? waitForHealth({port, token, fetchImpl, timeoutMs: 500})
      : false;
  }

  async function provisionInPlace(context, state, enable) {
    const {paths, config: old, homes, registrations} = state;
    if (!old) return skipped('config_missing');
    const token = readToken(context.userHome);
    if (!token) return skipped('token_missing');
    checkPrivateDirectories(paths.root, true);
    const enabled = enable ?? old.enabled;
    const config = {
      schema: 1, enabled, packageVersion: old.packageVersion, port: old.port,
      endpoint: '/mcp', statusEndpoint: '/arc/status', nodePath: old.nodePath, homes, env: old.env, registrations,
      packageRoot: path.resolve(packageRoot ?? context.packageRoot),
    };
    await retryRemovals(context, state);
    save(context, config, state);
    if (!enabled) return lifecycleResult(context, false, state);
    for (const [id, home] of Object.entries(homes)) {
      if (!registrations[id].pendingRemoval) {
        await updateRegistration(context, state, id, {
          home, registration: {url: arcUrl(old.port), token}, previous: registrations[id],
        });
      }
    }
    const pairNotices = await registerPairs(context, state, config.nodePath);
    save(context, config, state);
    const outcome = lifecycleResult(context, true, state);
    outcome.rows.push(...pairNotices);
    return outcome;
  }

  async function provision(context, state, {enable, restart = false, inPlace = false} = {}) {
    if (inPlace) return provisionInPlace(context, state, enable);
    const {paths, config: old, env, homes, registrations, service, layout} = state;
    const root = packageRoot ?? context.packageRoot;
    checkPrivateDirectories(paths.root, true);
    const {version, leftovers} = copyServer(root, paths.serverDir);
    try {
      return await finishProvision({context, state, enable, restart, version, leftovers});
    } catch (error) {
      // Keep the warning about old copies that could not be removed.
      if (leftovers.length && error !== null && typeof error === 'object' && !Array.isArray(error.leftovers)) {
        try {
          error.leftovers = leftovers;
        } catch {
          // A frozen error keeps its own rows.
        }
      }
      throw error;
    }
  }

  async function finishProvision({context, state, enable, restart, version, leftovers}) {
    const {config: old, env, homes, registrations, service, layout, paths} = state;
    const warnings = [];
    const restartService = async () => {
      const result = await service.restart();
      warnings.push(...result.warnings ?? []);
      return result;
    };
    const report = outcome => {
      outcome.rows.push(...launcherRows(warnings), ...leftoverRows(leftovers));
      return outcome;
    };

    const enabled = enable ?? old?.enabled ?? true;
    const recorded = PORT_CANDIDATES.includes(old?.port) ? old.port : DEFAULT_PORT;
    const oldToken = readToken(context.userHome);
    const token = oldToken ?? createToken();
    if (!oldToken) writeToken(context.userHome, token);
    const port = enabled
      ? await choosePort({recorded, isListenable, isOwnServer: candidate => ownServer(candidate, oldToken)})
      : recorded;
    const config = {
      schema: 1, enabled, packageVersion: version, port: port ?? recorded,
      endpoint: '/mcp', statusEndpoint: '/arc/status', nodePath: process.execPath, homes, env, registrations,
      packageRoot: paths.serverDir,
    };
    await retryRemovals(context, state);
    save(context, config, state);
    if (!enabled) return report(lifecycleResult(context, false, state));
    if (port === null) return report(lifecycleResult(context, true, state, {reason: 'port_unavailable'}));

    const windows = layout.kind === 'windows-run';
    const hasUnit = fs.existsSync(layout.unitPath);
    let result = await service.write({nodePath: config.nodePath});
    // On Windows a start does nothing while an earlier server runs, so On always restarts, exactly once.
    if (result.ok) result = windows || hasUnit && old?.enabled !== false ? await restartService() : await service.start();
    if (result.ok && restart && !windows && (!hasUnit || old?.enabled === false)) result = await restartService();
    if (!result.ok) return report(lifecycleResult(context, true, state, result));
    if (!await waitForHealth({port, token, fetchImpl})) {
      return report(lifecycleResult(context, true, state, {reason: 'health_timeout', ...state.lastCommand()}));
    }
    // Windows cannot delete the addon a running server holds. That server has ended now, so remove its copy.
    // In place: the failure path reads this array.
    if (layout.kind === 'windows-run' && leftovers.length) {
      leftovers.splice(0, leftovers.length, ...removeServerCopies(paths.serverDir));
    }
    const permissionRows = [];
    for (const [id, home] of Object.entries(homes)) {
      if (!registrations[id].pendingRemoval) {
        const narrowedMode = await updateRegistration(context, state, id, {
          home, registration: {url: arcUrl(port), token}, previous: registrations[id],
        });
        if (narrowedMode !== undefined) {
          const permissions = narrowedMode.toString(8).padStart(4, '0');
          permissionRows.push(`MCP: ${platformLabel(id, state.registry)} config permissions narrowed to ${permissions}`);
        }
      }
    }
    const pairNotices = await registerPairs(context, state, config.nodePath);
    save(context, config, state);
    const outcome = lifecycleResult(context, true, state);
    outcome.rows.push(...permissionRows, ...pairNotices);
    return report(outcome);
  }

  async function unregister(context, state, id, useResolvedHome = false) {
    const saved = state.config?.registrations?.[id];
    const target = saved?.pendingRemoval ? state.removalTargets[id] : undefined;
    // The file-based clients can also verify ownership when the config was lost.
    const descriptor = state.registry.getPlatform(id)?.mcp;
    const fallback = useResolvedHome && descriptor?.method === 'file' ? resolveTargets(context).targets[id]?.home : undefined;
    const home = target?.home ?? state.config?.homes?.[id] ?? state.homes[id] ?? fallback;
    if (!home) return;
    const env = target?.env ?? state.config?.env ?? state.env;
    // Claude requires the original ownership evidence even after a failed attempt.
    const previous = target?.wasRegistered ? {state: 'registered'} : saved;
    await updateRegistration(context, state, id, {home, env, previous});
    const result = state.registrations[id];
    if (result.state === 'failed') {
      state.registrations[id] = {...result, reason: 'unregister_failed', removalReason: result.reason, pendingRemoval: true};
      state.removalTargets[id] = {home, env, wasRegistered: previous?.state === 'registered'};
      return;
    }
    delete state.removalTargets[id];
    if (!state.homes[id] && result.state === 'not_registered') {
      state.registrations[id] = {state: 'not_installed'};
    }
  }

  function saveDisabled(context, state) {
    const {config, paths, homes, env, registrations} = state;
    if (config) {
      save(context, {...config, enabled: false, registrations}, state);
      return;
    }
    const root = packageRoot ?? context.packageRoot;
    const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    checkPrivateDirectories(paths.root, true);
    save(context, {
      schema: 1, enabled: false, packageVersion: version, port: DEFAULT_PORT,
      endpoint: '/mcp', statusEndpoint: '/arc/status', nodePath: process.execPath, homes, env, registrations,
      packageRoot: path.resolve(root),
    }, state);
  }

  async function decommission(context, state, remove) {
    const {config, paths, registrations, service, layout} = state;
    for (const id of PLATFORMS) {
      await unregister(context, state, id, remove);
      await unregisterPair(context, state, id, remove);
    }
    const shouldStop = layout.kind === 'windows-run' ||
      fs.existsSync(layout.unitPath) && (layout.kind !== 'systemd' || config?.enabled !== false ||
        await ownServer(config.port, readToken(context.userHome)));
    const stopped = shouldStop ? await service.stop() : {ok: true};
    const pending = hasPendingRemoval(state);
    if (!remove || pending || (!stopped.ok && config)) saveDisabled(context, state);
    if (!remove || !stopped.ok) {
      return lifecycleResult(context, false, state, stopped.ok ? undefined : stopped);
    }
    const deleted = await service.remove();
    if (!deleted.ok) return lifecycleResult(context, false, state, deleted);
    if (pending) return lifecycleResult(context, false, state);
    fs.rmSync(paths.root, {recursive: true, force: true});
    try {
      fs.rmdirSync(path.dirname(paths.root));
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
    return lifecycleResult(context, false, state);
  }

  async function removePlatform(context, state, id) {
    await unregister(context, state, id, true);
    await unregisterPair(context, state, id, true);
    const {config, homes, registrations, service, layout} = state;
    delete homes[id];
    if (registrations[id].state === 'not_registered') registrations[id] = {state: 'not_installed'};
    if (state.pairRegistrations[id]?.state === 'not_registered') state.pairRegistrations[id] = {state: 'not_installed'};
    if (!config) {
      if (hasPendingRemoval(state)) saveDisabled(context, state);
      return lifecycleResult(context, false, state);
    }
    const updated = {...config, homes, registrations};
    save(context, updated, state);
    let warnings = [];
    const report = outcome => {
      outcome.rows.push(...launcherRows(warnings));
      return outcome;
    };
    if (config.enabled && fs.existsSync(layout.unitPath)) {
      const result = await service.restart();
      if (!result.ok) return lifecycleResult(context, true, state, result);
      warnings = result.warnings ?? [];
      const token = readToken(context.userHome);
      if (!token || !await waitForHealth({port: config.port, token, fetchImpl})) {
        return report(lifecycleResult(context, true, state, {reason: 'health_timeout', ...state.lastCommand()}));
      }
    }
    return report(lifecycleResult(context, config.enabled, state));
  }

  function guarded(action, operation) {
    return async (context, ...args) => {
      try {
        if (!run) {
          if (process.env.ARC_MCP_SYSTEM === 'off') return skipped('disabled_by_environment');
          if (context.userHome !== os.userInfo().homedir) return skipped('home_override');
        }
        return await withManagementLock(context, {holder: 'tui', operation}, locked => {
          const state = contextState(locked);
          return action(locked, state, ...args);
        });
      } catch (error) {
        return unexpectedFailure(error);
      }
    };
  }

  return {
    ensure: guarded(provision, 'ensure'),
    enable: guarded((context, state) => provision(context, state, {enable: true}), 'enable'),
    disable: guarded((context, state) => decommission(context, state, false), 'disable'),
    removePlatform: guarded(removePlatform, 'uninstall'),
    removeAll: guarded((context, state) => decommission(context, state, true), 'uninstall'),
  };
}

export async function runMcpStep(context, operation, result) {
  if (!context.mcp || result.code !== 0 || result.interrupted || context.signal?.aborted) return result;
  const {kind, target} = typeof operation === 'string' ? {kind: operation} : operation;
  let mcp;
  try {
    if (kind === 'uninstall') {
      mcp = target === 'all' || !Object.keys(installedHomes(context)).length
        ? await context.mcp.removeAll(context)
        : await context.mcp.removePlatform(context, target);
    } else {
      mcp = context.mcpInPlace === true
        ? await context.mcp.ensure(context, {restart: false, inPlace: true})
        : await context.mcp.ensure(context, {restart: kind === 'upgrade'});
    }
  } catch (error) {
    mcp = unexpectedFailure(error);
  }
  return {...result, mcp, messages: [...(result.messages ?? []), ...mcp.rows]};
}
