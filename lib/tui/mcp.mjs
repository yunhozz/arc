import path from 'node:path';
import {platformAccent} from '../color/palette.mjs';
import {readMcpState} from '../mcp/status-client.mjs';
import {installerRegistryOf, platformLabel} from '../platforms/index.mjs';
import {arrowValue, cellWidth, escapeTerminalText, fitChoiceRow, wrapDetailRows} from './render.mjs';

const installFirst = 'Install ARC with Configure first.';
const offWarning = '⚠ MCP is off. Orchestrator uses direct node calls on every platform.';
const sandboxWarning = 'MCP calls run outside the host CLI sandbox with your user permissions.';
const dash = '—';
const registrationLabels = {
  registered: ['● Yes', 'ok'],
  not_registered: ['○ No', 'muted'],
  not_installed: ['○ No', 'muted'],
  unsupported: ['◌ Not supported', 'warn'],
  user_entry: ['◌ User entry', 'warn'],
  failed: ['● Failed', 'error'],
};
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

export function mcpHomeLine(state, {callsInWindow = state.status?.activity?.callsInWindow ?? 0} = {}) {
  if (state.setup !== 'ok') return {text: 'MCP ◌ Not set up', tone: 'warn'};
  if (!state.enabled) return {text: 'MCP ⚠ Off', tone: 'warn'};
  if (!healthy(state)) return {text: 'MCP ● Not responding', tone: 'error'};
  return {text: 'MCP ● On · ' + callsInWindow + ' calls in 5 min', tone: 'ok'};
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
const countOf = value => Number.isFinite(Number(value)) ? Number(value) : 0;

function sectionHeading(name, scope, width) {
  const lead = '── ' + name + ' · ' + scope + ' ';
  const text = lead + '─'.repeat(Math.max(0, Math.min(width - 3, 38) - lead.length));
  const nameEnd = 3 + name.length, scopeEnd = nameEnd + 3 + scope.length;
  return {text, spans: [
    {from: 0, to: 3, role: 'rule', fg: ruleFg}, {from: 3, to: nameEnd, role: 'title', fg: titleFg, bold: true},
    {from: nameEnd, to: scopeEnd, role: 'muted'}, {from: scopeEnd, to: text.length, role: 'rule', fg: ruleFg},
  ]};
}

function activityStrip(activity, width) {
  const items = [['Calls', countOf(activity.callsInWindow)], ['Errors', countOf(activity.errorsInWindow)], ['In flight', countOf(activity.inFlight)]]
    .map(([label, value]) => ({label, value, text: label + ' ' + value}));
  const roomy = items.reduce((sum, {text}, index) => sum + text.length + (index < 2 ? Math.max(2, 16 - text.length) : 0), 0) <= width - 3;
  let text = '';
  const spans = [];
  for (const [index, item] of items.entries()) {
    const valueAt = text.length + item.label.length + 1;
    spans.push({from: text.length, to: valueAt - 1, role: 'muted'});
    if (item.value === 0) spans.push({from: valueAt, to: valueAt + String(item.value).length, role: 'muted'});
    else if (item.label === 'Errors') spans.push({from: valueAt, to: valueAt + String(item.value).length, role: 'error'});
    text += index < 2 ? item.text + ' '.repeat(roomy ? Math.max(2, 16 - item.text.length) : 2) : item.text;
  }
  return {text, spans};
}

function topToolRows(activity, width) {
  const top = Object.entries(activity.callsByTool ?? {}).map(([tool, count]) => [escapeTerminalText(tool), countOf(count)])
    .sort((a, b) => b[1] - a[1]).slice(0, 3);
  const available = width - 3;
  if (!top.length) return {oneLine: {text: 'No calls yet', tone: 'muted'}, bars: undefined};
  const groups = top.map(([tool, count]) => tool + ' ' + count);
  let line = '';
  for (const [index, group] of groups.entries()) {
    const next = line ? line + '   ' + group : group;
    if (textWidth(next) + (index < groups.length - 1 ? 4 : 0) > available && line) {
      line += '   …';
      break;
    }
    line = next;
  }
  const nameWidth = Math.max(...top.map(([tool]) => textWidth(tool))), numberWidth = Math.max(...top.map(([, count]) => String(count).length));
  const barWidth = Math.min(20, available - (nameWidth + 3) - numberWidth - 2), most = Math.max(...top.map(([, count]) => count));
  if (barWidth < 4) return {oneLine: {text: line}, bars: undefined};
  const bars = top.map(([tool, count]) => {
    const size = count > 0 ? Math.max(1, Math.round(count / most * barWidth)) : 0;
    const head = padCells(tool, nameWidth + 3) + String(count).padStart(numberWidth) + '  ';
    return {text: head + '▆'.repeat(size), spans: [{from: head.length, to: head.length + size, role: 'rule', fg: ruleFg}]};
  });
  return {oneLine: {text: line}, bars};
}

function registrationTargets(state, platforms, registry) {
  const registrations = registrationsOf(state);
  const installed = platforms
    ? new Set(platforms.filter(isInstalled).map(({platform}) => platform))
    : new Set(Object.keys(state.config?.homes ?? {}));
  return registry.byDisplayOrder().filter(({runtime:{id}, mcp}) =>
    installed.has(id) && mcp?.supported && registrations[id]?.state !== 'unsupported');
}

function mcpDetails(state, {width = 80, maxRows = Infinity, now = Date.now(), registry = installerRegistryOf(), platforms} = {}) {
  const rows = [];
  const add = (text, tone, spans) => rows.push({text: fitChoiceRow(escapeTerminalText(text), width), tone, spans});
  const field = (label, value, tone) => add(label.padEnd(20) + value, tone);

  if (state.setup !== 'ok') {
    field('Health', '◌ Not set up — run Configure', 'warn');
    return rows;
  }
  if (!state.enabled) {
    const names = registrationTargets(state, platforms, registry).map(({runtime}) => runtime.label);
    add('');
    for (const line of wrapDetailRows([offWarning], width)) add(line, 'warn');
    const targetLine = names.length ? '  Turn on to start the local server and register ' + names.join(', ') + '.'
      : '  Turn on to start the local server.';
    for (const line of wrapDetailRows([targetLine], width)) add(line);
    return rows;
  }

  const {server, activity} = healthy(state) ? state.status ?? {} : {};
  field('Address', '127.0.0.1:' + state.config.port);
  if (healthy(state)) field('Health', '● Responding (' + state.latencyMs + ' ms)', 'ok');
  else field('Health', '● Not responding — ' + state.reason, 'error');
  field('Version · Uptime', (server?.packageVersion ?? state.config.packageVersion ?? dash) +
    ' · ' + (server?.uptimeMs == null ? dash : duration(server.uptimeMs)));
  add('');
  add('Platform   Registered     Calls   Last call');
  const registrations = registrationsOf(state);
  for (const {runtime:{id, label}, mcp} of registry.byDisplayOrder()) {
    const registration = registrations[id]?.state ?? (mcp?.supported ? 'not_installed' : 'unsupported');
    const [status, tone] = Object.hasOwn(registrationLabels, registration) ? registrationLabels[registration] : registrationLabels.not_installed;
    const stats = activity?.byPlatform?.[id];
    const platformColumn = label.padEnd(11);
    const calls = String(stats?.calls ?? dash).padStart(4);
    const accent = platformAccent(id);
    add(platformColumn + status.padEnd(16) + calls + '   ' + relativeCall(stats?.lastCallAt, now), undefined, [
      {from: 0, to: [...label].length, role: accent.role, fg: accent.rgb},
      {from: [...platformColumn].length, to: [...platformColumn + status].length, role: tone},
    ]);
  }

  if (rows.length >= maxRows) return rows.slice(0, maxRows);
  if (activity) {
    // Later groups are added only when the earlier ones fit, so growing taller never hides a row.
    // Blank lines come last: they are added only from rows left over after the content, so they never push content out.
    const room = maxRows - rows.length, strip = activityStrip(activity, width), tools = topToolRows(activity, width);
    const heading = (name, scope) => {const {text, spans} = sectionHeading(name, scope, width);add(text, undefined, spans);};
    const extra = tools.bars ? tools.bars.length - 1 : 0;
    const need = room >= 4 ? (tools.bars && room >= 4 + extra ? 4 + extra : 4) : room >= 2 ? 2 : 0;
    const spare = room - need;
    if (need >= 2) {
      if (spare >= 1) add('');
      heading('Activity', 'last 5 min');
      add(strip.text, undefined, strip.spans);
    }
    if (need >= 4) {
      if (spare >= 2) add('');
      heading('Top tools', 'since start');
      if (need > 4) for (const {text, spans} of tools.bars) add(text, undefined, spans);
      else add(tools.oneLine.text, tools.oneLine.tone);
    }
  }
  return rows;
}

export function mcpScreenRows(state, options) {
  return mcpDetails(state, options).map(({text}) => text);
}

export function mcpConfirmRows(kind, {targets, registry = installerRegistryOf()}) {
  const turningOn = kind === 'on';
  const label = turningOn ? 'Turn on' : 'Turn off';
  return {
    title: label + ' MCP',
    rows: [
      turningOn ? 'Start the local MCP server and register it in:'
        : 'Stop the local MCP server and remove its registration from:',
      ...targets.map(target => '  ' + platformLabel(target.platform, registry).padEnd(9) + target.path),
      turningOn ? sandboxWarning : 'ARC workflows stop while MCP is off. Turn it on again in Status to resume.',
    ],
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

function errorsSummary(state, now) {
  const list = errorListOf(state);
  if (!list) return dash;
  return list.length ? list.length + ' · newest ' + relativeCall(list[0]?.at, now) : 'None';
}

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

export async function runMcpScreen({
  ui, context, api, readState = readMcpState, setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval, initialState, platforms: initialPlatforms, now = () => Date.now(),
}) {
  const registry = installerRegistryOf(context);
  const platforms = initialPlatforms ?? await api.collectStatus(context);
  if (!platforms.some(isInstalled)) {
    await ui.menu('MCP Server', [], {info: [installFirst], backRow: true});
    return;
  }

  const read = () => readState({userHome: context.userHome, timeoutMs: 800});
  const serverActions = ['Server', 'Recent errors', 'Apply'];
  let cache = initialState ?? await read();
  const poll = () => startPoll({read, onResult: state => { cache = state; }, setInterval, clearInterval});
  // The changed value, selected row and notice outlive each menu so a cancelled or failed Apply keeps them.
  let wanted, selected = 0, notice = [];
  while (true) {
    let detailRows = [];
    const stop = poll();
    let choice;
    try {
      choice = await ui.menu('MCP Server', serverActions, {
        backRow: true, refreshMs: 1000, infoAfterRows: true, rowsAfterInfo: 3, gapAfterRow: 1, fitRows: true, selected, notice: () => notice,
        actionKinds: [undefined, undefined, 'confirm'],
        titleDetails: () => cache.enabled ? {spinner: true, suffix: 'live · 1s', rule: true} : {rule: true},
        info: ({columns, rows}) => {
          // Leave room for the heading, Server, a blank line, Recent errors, Apply and Back, and the navigation footer.
          // The blank line between Recent errors and Apply is added by the menu only from rows the details leave unused.
          detailRows = mcpDetails(cache, {width: columns, maxRows: rows === undefined ? Infinity : rows - 11, now: now(), registry, platforms});
          return detailRows.map(({text}) => text);
        },
        infoTones: index => detailRows[index]?.tone,
        infoSpans: index => detailRows[index]?.spans,
        formatRow: (row, {selected, frame}) =>
          row === 'Server' ? row.padEnd(20) + arrowValue((wanted ?? cache.enabled) ? 'On' : 'Off', frame, selected === 0)
            : row === 'Recent errors' ? row.padEnd(20) + errorsSummary(cache, now()) : row,
        onHorizontal: ({selected}) => {
          if (selected === 0) {
            wanted = !(wanted ?? cache.enabled);
            notice = [];
          }
        },
      });
    } finally {
      stop();
    }
    // Server only changes the displayed value. Only Apply can request the change. Back is outside the supplied actions.
    const action = serverActions[choice];
    if (action === undefined) return;
    selected = choice;
    if (action === 'Server') {
      wanted = !(wanted ?? cache.enabled);
      notice = [];
      continue;
    }
    if (action === 'Recent errors') {
      await showRecentErrors({ui, getState: () => cache, startPoll: poll, now, registry});
      continue;
    }
    if (wanted === undefined || wanted === Boolean(cache.enabled)) {
      notice = ['No changes to apply.'];
      continue;
    }
    notice = [];
    const kind = wanted ? 'on' : 'off';
    const targets = confirmTargets(kind, cache, platforms, context, registry);
    const {title, rows, action: confirm} = mcpConfirmRows(kind, {targets, registry});
    if (await ui.menu(title, [confirm.label], {
      backRow: true, selected: 1, info: rows, actionKinds: [confirm.tone],
      titleDetails: () => ({rule: true}), infoTones: rows.map(row => row === sandboxWarning ? 'warn' : undefined),
    }) !== 0) continue;
    const operation = wanted ? api.enable : api.disable;
    const result = await ui.busy(() => operation(context));
    cache = await read();
    if (result.status === 'ok') wanted = undefined;
    else await ui.page(title, result.rows);
  }
}

export {duration, relativeCall, errorLabels, registrationsOf, healthy, isInstalled, errorListOf, ruleFg, titleFg, sandboxWarning};
