import path from 'node:path';
import {platformAccent} from '../color/palette.mjs';
import {installerRegistryOf, platformLabel} from '../platforms/index.mjs';
import {cellWidth, escapeTerminalText, fitChoiceRow} from './render.mjs';

const sandboxWarning = 'MCP calls run outside the host CLI sandbox with your user permissions.';
const dash = '—';
const errorLabels = {
  client_disconnected: 'timeout',
  runtime_error: 'runtime error',
  server_error: 'server error',
};
const ruleFg = [36, 140, 106];
const titleFg = [110, 231, 183];
const isInstalled = status => status.state === 'installed';
const healthy = state => state.enabled === true && state.health === 'ok';
const registrationsOf = state => state.status?.registrations ?? state.config?.registrations ?? {};

export function mcpHomeLine(state, {now = Date.now()} = {}) {
  if (state.setup !== 'ok') return {text: 'MCP ◌ Not set up', tone: 'warn'};
  if (!state.enabled) return {text: 'MCP ⚠ Off', tone: 'warn'};
  if (!healthy(state)) return {text: 'MCP ● Not responding', tone: 'error'};
  let latest = -Infinity, timestamp;
  for (const {lastCallAt} of Object.values(state.status?.activity?.byPlatform ?? {})) {
    const at = Date.parse(lastCallAt);
    if (Number.isFinite(at) && at > latest) {
      latest = at;
      timestamp = lastCallAt;
    }
  }
  const usage = timestamp === undefined ? 'not used yet' : 'last call ' + relativeCall(timestamp, now);
  return {text: 'MCP ● On · ' + usage, tone: 'ok'};
}

function duration(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds >= 3600) return Math.floor(seconds / 3600) + 'h ' + Math.floor(seconds % 3600 / 60) + 'm';
  if (seconds >= 60) return Math.floor(seconds / 60) + 'm';
  return seconds + 's';
}

function relativeCall(timestamp, now) {
  const at = Date.parse(timestamp);
  return Number.isFinite(at) ? duration(now - at) + ' ago' : dash;
}

const textWidth = text => [...text].reduce((sum, character) => sum + cellWidth(character), 0);
const padCells = (text, size) => text + ' '.repeat(Math.max(0, size - textWidth(text)));
function registrationTargets(state, platforms, registry) {
  const registrations = registrationsOf(state);
  const installed = platforms
    ? new Set(platforms.filter(isInstalled).map(({platform}) => platform))
    : new Set(Object.keys(state.config?.homes ?? {}));
  return registry.byDisplayOrder().filter(({runtime:{id}, mcp}) =>
    installed.has(id) && mcp?.supported && registrations[id]?.state !== 'unsupported');
}

export function mcpConfirmRows(kind, {targets, registry = installerRegistryOf()}) {
  const turningOn = kind === 'on';
  const label = turningOn ? 'Turn on' : 'Turn off';
  const rows = [
    turningOn ? 'Start the local MCP server and register it in:'
      : 'Stop the local MCP server and remove its registration from:',
    ...targets.map(target => '  ' + platformLabel(target.platform, registry).padEnd(9) + target.path),
    turningOn ? sandboxWarning : 'ARC workflows stop while MCP is off. Turn it on again in Status to resume.',
  ];
  return {
    title: label + ' MCP',
    rows, compactRows: [rows.at(-1)],
    action: {label, tone: turningOn ? 'confirm' : 'danger'},
  };
}

export function confirmTargets(kind, cache, platforms, context, registry) {
  const registrations = kind === 'off' ? cache.config?.registrations ?? registrationsOf(cache) : registrationsOf(cache);
  const candidates = kind === 'on' ? registrationTargets(cache, platforms, registry)
    : registry.byDisplayOrder().filter(({runtime:{id}, mcp}) => mcp && registrations[id]?.state === 'registered');
  return candidates.map(({runtime, mcp}) => {
    const saved = kind === 'off' ? cache.config : undefined;
    const env = saved?.env ?? context.env;
    const home = saved?.homes?.[runtime.id] ?? platforms.find(({platform}) => platform === runtime.id)?.target?.home
      ?? runtime.home.resolve({...context, env});
    const filename = mcp.configFile({home, userHome: context.userHome, env});
    const relative = path.relative(context.userHome, filename);
    const inHome = relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
    return {platform: runtime.id, path: inHome ? '~/' + relative : filename};
  });
}

const errorKey = error => [error?.at, error?.tool, error?.platform, error?.kind].join('\u0000');
const errorListOf = state => healthy(state) && Array.isArray(state.status?.activity?.recentErrors) ? state.status.activity.recentErrors : undefined;

// Rows are prepended when new errors arrive, so a scrolled view moves down by the number of new rows.
function prependedCount(previous, next) {
  if (!previous.length || !next.length || errorKey(previous[0]) === errorKey(next[0])) return 0;
  for (let count = 1; count < next.length; count++) {
    const size = Math.min(previous.length, next.length - count);
    if (Array.from({length: size}, (_, index) => index).every(index => errorKey(next[count + index]) === errorKey(previous[index]))) return count;
  }
  return 0;
}

function errorTable(list, {width, now, registry}) {
  const platformWidth = 11;
  const cells = list.map(({at, tool, platform, kind}) => {
    let label = typeof platform === 'string' && platform ? escapeTerminalText(platformLabel(platform, registry)) : dash;
    if (textWidth(label) > platformWidth - 1) label = [...label].slice(0, platformWidth - 2).join('') + '…';
    return {
      label, accent: label === dash ? undefined : platformAccent(platform), tool: escapeTerminalText(tool || dash),
      error: Object.hasOwn(errorLabels, kind) ? errorLabels[kind] : escapeTerminalText(kind || dash), when: relativeCall(at, now),
    };
  });
  const toolWidth = Math.max(4, ...cells.map(({tool}) => textWidth(tool))) + 3;
  const errorWidth = Math.max(5, ...cells.map(({error}) => textWidth(error))) + 3;
  const lines = [{text: padCells('Platform', platformWidth) + padCells('Tool', toolWidth) + padCells('Error', errorWidth) + 'When'}];
  for (const {label, accent, tool, error, when} of cells) {
    const errorAt = platformWidth + toolWidth;
    lines.push({
      text: padCells(label, platformWidth) + padCells(tool, toolWidth) + padCells(error, errorWidth) + when,
      spans: [...accent ? [{from: 0, to: [...label].length, role: accent.role, fg: accent.rgb}] : [],
        {from: errorAt, to: errorAt + [...error].length, role: 'error'}],
    });
  }
  // When is dropped from every row together so the columns stay aligned.
  if (lines.some(({text}) => textWidth(text) > width - 3)) {
    const keep = platformWidth + toolWidth + errorWidth;
    for (const line of lines) line.text = [...line.text].slice(0, keep).join('').trimEnd();
  }
  return lines.map(({text, spans}) => ({text: fitChoiceRow(text, width), spans}));
}

export function startPoll({read, onResult, setInterval, clearInterval}) {
  let pending = false, active = true;
  const refresh = async () => {
    if (pending || !active) return;
    pending = true;
    let state;
    try {
      state = await read();
    } catch {
      // A failed refresh leaves the last readable status visible.
      return;
    } finally {
      pending = false;
    }
    if (active) onResult(state);
  };
  const timer = setInterval(refresh, 1000);
  return () => {
    active = false;
    clearInterval(timer);
  };
}

export async function showRecentErrors({ui, getState, startPoll, now, registry}) {
  let offset = 0, previous = errorListOf(getState()) ?? [], last = {rows: [], total: 0, size: 1};
  const layout = ({columns, rows}) => {
    const cache = getState();
    const list = errorListOf(cache);
    if (list) {
      if (offset > 0) offset += prependedCount(previous, list);
      previous = list;
    }
    const message = !cache.enabled ? 'MCP is off.' : !list ? 'The MCP server is not responding.'
      : !list.length ? 'No errors since the server started.' : undefined;
    if (message) return last = {rows: [{text: message, tone: 'muted'}], total: 0, size: 1, position: ''};
    const table = errorTable(list, {width: columns, now: now(), registry});
    const size = rows === undefined ? list.length : Math.max(1, rows - 9);
    offset = Math.max(0, Math.min(offset, list.length - size));
    const position = list.length > size ? (offset + 1) + '-' + Math.min(offset + size, list.length) + '/' + list.length : '';
    return last = {rows: [table[0], ...table.slice(1 + offset, 1 + offset + size)], total: list.length, size, position};
  };
  const stop = startPoll();
  try {
    await ui.menu('Recent errors', [], {
      backRow: true, refreshMs: 1000, hint: 'page',
      titleDetails: state => ({
        spinner: getState().enabled === true, rule: true,
        suffix: [layout(state).position, getState().enabled ? 'live · 1s' : ''].filter(Boolean).join(' · '),
      }),
      info: state => layout(state).rows.map(({text}) => text),
      infoTones: index => last.rows[index]?.tone,
      infoSpans: index => last.rows[index]?.spans,
      onVertical: ({direction}) => {
        offset = Math.max(0, Math.min(offset + (direction === 'down' ? 1 : -1), last.total - last.size));
      },
    });
  } finally {
    stop();
  }
}

export {duration, relativeCall, errorLabels, registrationsOf, healthy, isInstalled, errorListOf, ruleFg, titleFg, sandboxWarning};
