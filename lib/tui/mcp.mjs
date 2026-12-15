import path from 'node:path';
import {platformAccent} from '../color/palette.mjs';
import {readMcpState} from '../mcp/status-client.mjs';
import {installerRegistryOf, platformLabel} from '../platforms/index.mjs';
import {arrowValue, escapeTerminalText, fitChoiceRow, wrapDetailRows} from './render.mjs';

const installFirst = 'Install ARC with Configure first.';
const offWarning = '⚠ MCP is off. Orchestrator uses direct node calls on every platform.';
const sandboxWarning = 'MCP calls run outside the host CLI sandbox with your user permissions.';
const callNotice = 'Calls that fell back to direct node calls are not counted.';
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

  if (activity) {
    add('');
    add('Activity   In flight ' + activity.inFlight + ' · Last 5 min ' + activity.callsInWindow + ' · Errors ' + activity.errorsInWindow);
    const top = Object.entries(activity.callsByTool ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 3);
    if (top.length) add('Top tools  ' + top.map(([tool, count]) => tool + ' ' + count).join(' · '));
    const history = activity.recentErrors?.slice(0, Math.max(0, maxRows - rows.length - 3));
    if (history?.length) {
      add('');
      add('Recent errors');
      for (const {at, tool, kind} of history) {
        const clock = new Date(at).toLocaleTimeString('en-GB', {hour12: false});
        add(clock + '  ' + tool + '   ' + (errorLabels[kind] ?? kind));
      }
    }
  }
  const notice = wrapDetailRows([callNotice], width).map(text => ({text, tone: 'muted'}));
  return [...rows.slice(0, Math.max(0, maxRows - notice.length)), ...notice];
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
      turningOn ? sandboxWarning : 'Orchestrator will use direct node calls. Running work is not affected.',
    ],
    action: {label, tone: turningOn ? 'confirm' : 'danger'},
  };
}

function confirmTargets(kind, cache, platforms, context, registry) {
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

export async function runMcpScreen({
  ui, context, api, readState = readMcpState, setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval, initialState, platforms: initialPlatforms,
}) {
  const registry = installerRegistryOf(context);
  const platforms = initialPlatforms ?? await api.collectStatus(context);
  if (!platforms.some(isInstalled)) {
    await ui.menu('MCP Server', [], {info: [installFirst], backRow: true});
    return;
  }

  const read = () => readState({userHome: context.userHome, timeoutMs: 800});
  const serverActions = ['Server', 'Apply'];
  let cache = initialState ?? await read();
  // The changed value, selected row and notice outlive each menu so a cancelled or failed Apply keeps them.
  let wanted, selected = 0, notice = [];
  while (true) {
    let pending, active = true, detailRows = [];
    const refresh = async () => {
      if (pending) return;
      pending = Promise.resolve().then(read);
      try {
        const state = await pending;
        if (active) cache = state;
      } catch {
        // A failed refresh leaves the last readable status visible.
      } finally {
        pending = undefined;
      }
    };
    const timer = setInterval(refresh, 1000);
    let choice;
    try {
      choice = await ui.menu('MCP Server', serverActions, {
        backRow: true, refreshMs: 1000, infoAfterRows: true, rowsAfterInfo: 2, fitRows: true, selected, notice: () => notice,
        titleDetails: () => cache.enabled ? {spinner: true, suffix: 'live · 1s', rule: true} : {rule: true},
        info: ({columns, rows}) => {
          // Leave room for the heading, Server, a blank line, Apply and Back, and the navigation footer.
          detailRows = mcpDetails(cache, {width: columns, maxRows: rows === undefined ? Infinity : rows - 10, registry, platforms});
          return detailRows.map(({text}) => text);
        },
        infoTones: index => detailRows[index]?.tone,
        infoSpans: index => detailRows[index]?.spans,
        formatRow: (row, {selected, frame}) =>
          row === 'Server' ? row.padEnd(20) + arrowValue((wanted ?? cache.enabled) ? 'On' : 'Off', frame, selected === 0) : row,
        onHorizontal: ({selected}) => {
          if (selected === 0) {
            wanted = !(wanted ?? cache.enabled);
            notice = [];
          }
        },
      });
    } finally {
      active = false;
      clearInterval(timer);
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
