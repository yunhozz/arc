import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readRuntimeCore, renderRuntimeEntry, runtimeCoreRoot} from '../installer/runtime-core.mjs';
import {OBSERVE_WAIT_LIMIT_MS} from '../mcp/tools.mjs';
import {validateWatchInput, watchSnapshot} from '../watch/snapshot.mjs';
import {readManagementLock} from './lock.mjs';
import {createManagementContext, currentInstallState} from './operations.mjs';
import {applyConfigure as applyConfigureWithContext,previewConfigure as previewConfigureWithContext} from './configure-api.mjs';
import {collectStatus} from './status.mjs';
import {checkUpdate} from './version-check.mjs';

// Management API for the MCP server (spec 5.6). Every function returns {exitCode, result}.

function assertCwd(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('cwd must be an absolute path');
  if (!fs.statSync(cwd).isDirectory()) throw new Error('cwd must be a directory');
}

function entryState(home, userHome) {
  if (!home) return 'absent';
  const file = path.join(home, 'skills', 'arc', 'runtime', 'cli.mjs');
  let stat;
  try { stat = fs.lstatSync(file); } catch { return 'absent'; }
  if (!stat.isFile()) return 'legacy';
  try { return fs.readFileSync(file).equals(renderRuntimeEntry(userHome)) ? 'core' : 'legacy'; } catch { return 'legacy'; }
}

function runtimeCoreOf({userHome, server, loadedRuntimeHash}) {
  const {state, manifest} = readRuntimeCore(userHome);
  const runtimeHash = manifest?.runtimeHash ?? null;
  const mismatch = state === 'ready' &&
    (manifest.packageVersion !== server.packageVersion || (loadedRuntimeHash != null && loadedRuntimeHash !== runtimeHash));
  return {
    state: mismatch ? 'mismatch' : state, root: runtimeCoreRoot(userHome), packageVersion: manifest?.packageVersion ?? null,
    runtimeHash, loadedRuntimeHash: loadedRuntimeHash ?? null,
  };
}

function platformRow(status, userHome) {
  const home = status.target?.home ?? null;
  const settings = status.settings;
  return {
    platform: status.platform,
    state: status.state,
    home,
    entry: entryState(home, userHome),
    settings: settings ? {
      language: settings.language ?? null,
      runMode: settings.runMode ?? null,
      maxConcurrentSubagents: settings.limits?.max_concurrent_subagents ?? null,
    } : null,
    cliVersion: {version: status.cliVersion?.version ?? null, reason: status.cliVersion?.reason ?? null},
    authentication: {authStatus: status.authentication?.authStatus ?? 'unknown', reason: status.authentication?.reason ?? null},
    diagnostics: (status.diagnostics ?? []).map(error => String(error?.message ?? error)),
  };
}

const invalidInput = message => ({
  exitCode: 2, result: {workflowId: null, decision: 'deny', reasonCode: 'invalid_request', message},
});

// Returns {error} for a rejected input, otherwise {checkUpdate}.
function validateStatusInput(input) {
  if (input === undefined) return {checkUpdate: false};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return {error: 'input must be an object'};
  for (const key of Object.keys(input)) if (key !== 'checkUpdate') return {error: `unknown input key: ${key}`};
  if (input.checkUpdate !== undefined && typeof input.checkUpdate !== 'boolean') return {error: 'checkUpdate must be a boolean'};
  return {checkUpdate: input.checkUpdate === true};
}

export async function systemStatus({cwd, env, input, server, loadedRuntimeHash = null, userHome}) {
  const checked = validateStatusInput(input);
  if (checked.error) return invalidInput(checked.error);
  assertCwd(cwd);
  const context = await createManagementContext({cwd, env: {...env}, mcpInPlace: true, ...(userHome ? {userHome} : {})});
  let install;
  try {
    const {mode, platforms, anchor} = currentInstallState(context);
    install = {mode, platforms: [...platforms], anchor: anchor ?? null};
  } catch {
    install = {mode: 'unverified', platforms: [], anchor: null};
  }
  const [statuses, update] = await Promise.all([
    collectStatus(context, {codexCheck: 'local'}),
    checked.checkUpdate
      ? checkUpdate({currentVersion: server.packageVersion, env: {...env}, cwd: context.userHome})
      : null,
  ]);
  return {
    exitCode: 0,
    result: {
      schema: 1,
      packageVersion: server.packageVersion,
      server: {
        pid: server.pid, startedAt: server.startedAt, port: server.port, enabled: server.enabled,
        registrations: server.registrations ?? {}, recentErrors: server.recentErrors ?? [], observeWaitLimitMs: {...OBSERVE_WAIT_LIMIT_MS},
      },
      runtimeCore: runtimeCoreOf({userHome: context.userHome, server, loadedRuntimeHash}),
      install,
      platforms: statuses.map(status => platformRow(status, context.userHome)),
      management: {lock: readManagementLock(context.userHome)},
      update,
    },
  };
}

export async function watchEvents({cwd, env, input, userHome = os.homedir()}) {
  try {
    const options = validateWatchInput(input);
    return {exitCode: 0, result: await watchSnapshot({cwd, userHome, env: {...env}, ...options})};
  } catch (error) {
    if (error?.code !== 'invalid_request') throw error;
    return {exitCode: 2, result: {workflowId: null, decision: 'deny', reasonCode: 'invalid_request', message: error.message}};
  }
}

async function configureContext({cwd, env, userHome = os.homedir()}) {
  assertCwd(cwd);
  return createManagementContext({cwd, env: {...env}, mcpInPlace: true, userHome});
}

export async function previewConfigure(args) {
  return previewConfigureWithContext(await configureContext(args), args.input);
}

export async function applyConfigure(args) {
  return applyConfigureWithContext(await configureContext(args), args.input);
}
