import fs from 'node:fs';
import path from 'node:path';
import {resolveConfigHome} from '../runtime/local-cli.mjs';
import {DEFAULT_PLATFORM_REGISTRY} from '../runtime/platform-registry.mjs';
import {loadWatchModelSettings} from './anchor-store.mjs';
import {createGitRunner} from './git.mjs';
import {renderJson} from './render.mjs';
import {resolveScope} from './scope.mjs';
import {watchLocationLabel} from './status-line.mjs';
import {createWatcher} from './watcher.mjs';

export const SNAPSHOT_MAX_CHARS = 100000;
export const SNAPSHOT_MAX_TAIL = 200;
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;
const INPUT_KEYS = new Set(['platforms', 'tail', 'since', 'verbose']);

function invalid(message) {
  return Object.assign(new Error(message), {code: 'invalid_request'});
}

export function validateWatchInput(input) {
  if (input === undefined) return {};
  if (input === null || typeof input !== 'object' || Array.isArray(input)) throw invalid('input must be an object');
  for (const key of Object.keys(input)) if (!INPUT_KEYS.has(key)) throw invalid(`unknown input key: ${key}`);
  const {platforms, tail, since, verbose} = input;
  if (platforms !== undefined && (!Array.isArray(platforms) || platforms.some(item => typeof item !== 'string'))) {
    throw invalid('platforms must be an array of strings');
  }
  if (tail !== undefined && (!Number.isInteger(tail) || tail < 0 || tail > SNAPSHOT_MAX_TAIL)) {
    throw invalid(`tail must be an integer from 0 to ${SNAPSHOT_MAX_TAIL}`);
  }
  if (since !== undefined && (typeof since !== 'string' || !ISO_8601.test(since) || Number.isNaN(Date.parse(since)))) {
    throw invalid('since must be an ISO 8601 timestamp');
  }
  if (verbose !== undefined && typeof verbose !== 'boolean') throw invalid('verbose must be a boolean');
  return {platforms, tail, since, verbose};
}

// Same rule as resolveWatchHomes in index.mjs; index.mjs pulls in TTY modules, so it is repeated here.
function resolveHomes({registry, userHome, env, cwd}) {
  const homes = {}, homeErrors = {};
  for (const {id} of registry.byAnchorOrder()) {
    try { homes[id] = resolveConfigHome(id, {userHome, env, cwd, runtimePlatforms: registry}); }
    catch (cause) { homes[id] = null; homeErrors[id] = cause.message; }
  }
  return {homes, homeErrors};
}

function assertDirectory(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('cwd must be an absolute path');
  if (!fs.statSync(cwd).isDirectory()) throw new Error('cwd must be a directory');
}

/** Read-only snapshot of recent watch events for the scope of `cwd` (spec 5.6). */
export async function watchSnapshot({
  cwd, userHome, env = process.env, platforms: requested, tail = 20, since, verbose = false,
  registry = DEFAULT_PLATFORM_REGISTRY, git, now = Date.now,
}) {
  validateWatchInput({...(requested === undefined ? {} : {platforms: requested}), tail, ...(since === undefined ? {} : {since}), verbose});
  const known = new Set(registry.byDisplayOrder().map(({id}) => id));
  for (const platform of requested ?? []) if (!known.has(platform)) throw invalid(`unknown platform: ${platform}`);
  assertDirectory(cwd);

  const runGit = git ?? createGitRunner({env});
  const scope = await resolveScope({dir: cwd, git: runGit});
  const verified = registry.byDisplayOrder().filter(row => row.capabilities.watch.state === 'verified').map(({id}) => id);
  const wanted = verified.filter(id => requested === undefined || requested.includes(id));
  const {homes, homeErrors} = resolveHomes({registry, userHome, env, cwd});
  const disabled = Object.entries(homeErrors).filter(([platform]) => wanted.includes(platform))
    .map(([platform, message]) => ({platform, message}));
  const platforms = wanted.filter(platform => homes[platform] !== null);
  const display = scope.display ?? watchLocationLabel({dir: scope.roots[0], home: userHome});

  let events = [];
  if (platforms.length) {
    const modelSettings = await loadWatchModelSettings({homes, registry});
    const watcher = createWatcher({
      options: {platforms, tail, verbose, json: true}, homes: {...homes, user: userHome}, scope, git: runGit, now, registry, modelSettings,
    });
    try {
      const [, ...startup] = await watcher.start();
      events = startup.map(event => JSON.parse(renderJson(event)));
    } finally {
      await watcher.close();
    }
  }
  if (since !== undefined) events = events.filter(event => Date.parse(event.ts) > Date.parse(since));

  const tsOf = event => Date.parse(event.ts);
  const build = () => {
    const newest = events.reduce((best, event) => best === undefined || tsOf(event) > tsOf(best) ? event : best, undefined);
    return {schema: 1, scope: {kind: scope.kind, display}, platforms, disabled, events,
      truncated, cursor: newest?.ts ?? since ?? null};
  };
  let truncated = false;
  while (events.length && JSON.stringify(build()).length > SNAPSHOT_MAX_CHARS) {
    const oldest = events.reduce((best, event, index) => tsOf(event) < tsOf(events[best]) ? index : best, 0);
    events = events.filter((_, index) => index !== oldest);
    truncated = true;
  }
  return build();
}
