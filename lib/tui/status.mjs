import {platformAccent} from '../color/palette.mjs';
import {readMcpState} from '../mcp/status-client.mjs';
import {installerRegistryOf, platformLabel} from '../platforms/index.mjs';
import {
  confirmTargets, duration, errorLabels, errorListOf, healthy, isInstalled, mcpConfirmRows, mcpHomeLine,
  registrationsOf, relativeCall, ruleFg, sandboxWarning, showRecentErrors, startPoll, titleFg,
} from './mcp.mjs';
import {statusSummary} from './mode.mjs';
import {arrowValue, cellWidth, escapeTerminalText, fitChoiceRow, wrapDetailRows} from './render.mjs';

export const MAP_WIDTH = 67;
export const NARROW_BELOW = 70;

const BOX_START = 38;
const BOX_INNER = 27;
const LINE_WIDTH = 26;
const DASH = '—';
const rule = {role: 'rule', fg: ruleFg};
const title = {role: 'title', fg: titleFg, bold: true};
const pulse = {role: 'title', fg: [240, 255, 248], bold: true};
const dotRoles = new Map([
  ['Available', 'ok'], ['Available (auth unverified)', 'warn'], ['Incomplete', 'warn'],
  ['Unsupported version', 'warn'], ['Not verified', 'warn'], ['Unauthorized', 'error'], ['Not Available', 'muted'],
]);

const width = text => [...text].reduce((sum, ch) => sum + cellWidth(ch), 0);
const shorten = (text, cells) => fitChoiceRow(text, cells + 3);
const mapCellWidth = ch => ch === '…' || ch === DASH ? 1 : cellWidth(ch);
const mapWidth = text => [...text].reduce((sum, ch) => sum + mapCellWidth(ch), 0);
const pad = (text, cells) => text + ' '.repeat(Math.max(0, cells - mapWidth(text)));

function shortenMap(text, cells) {
  let used = mapWidth(text);
  if (used <= cells) return text;
  if (cells < 1) return '';
  const characters = [...text];
  while (used + 1 > cells) used -= mapCellWidth(characters.pop());
  return characters.join('') + '…';
}
const external = (value, fallback = DASH) => escapeTerminalText(value ?? fallback);
const activityOf = state => state.status?.activity;

function row(...parts) {
  let text = '', offset = 0;
  const spans = [];
  for (const part of parts) {
    const right = typeof part === 'string' ? {text: part, spans: []} : part;
    text += right.text;
    for (const span of right.spans) spans.push({...span, from: span.from + offset, to: span.to + offset});
    offset += [...right.text].length;
  }
  return {text, spans};
}

function ink(text, style) {
  return {text, spans: text ? [{...style, from: 0, to: [...text].length}] : []};
}

function fitRow({text, spans}, cells, fit = shorten) {
  const fitted = fit(text, cells);
  if (fitted === text) return {text, spans};
  const end = [...fitted].length;
  return {text: fitted, spans: spans.filter(span => span.from < end).map(span => ({...span, to: Math.min(span.to, end)}))};
}

export function sparkline(samples) {
  const values = samples.slice(-10);
  const top = Math.max(50, ...values.filter(value => value !== 'fail'));
  const blocks = '▁▂▃▄▅▆▇█';
  return row(ink('·'.repeat(10 - values.length), {role: 'muted'}), ...values.map(value => {
    if (value === 'fail') return ink('╳', {role: 'error'});
    const index = Math.max(0, Math.min(7, Math.ceil(value / top * 8) - 1));
    return ink(blocks[index], rule);
  }));
}

export function addSample(samples, state) {
  if (state.setup !== 'ok' || !state.enabled) return samples.slice();
  return [...samples.slice(-9), healthy(state) ? state.latencyMs : 'fail'];
}

export function createPulses() {
  return {baseline: undefined, started: new Map(), flash: new Set()};
}

export function trackCalls(pulses, state, at) {
  const activity = activityOf(state);
  pulses.flash = new Set();
  if (!activity) return;
  const baseline = new Map();
  for (const [id, data] of Object.entries(activity.byPlatform ?? {})) {
    const calls = data.calls ?? 0;
    baseline.set(id, calls);
    if (pulses.baseline && calls > (pulses.baseline.get(id) ?? 0)) {
      pulses.started.set(id, at);
      pulses.flash.add(id);
    }
  }
  pulses.baseline = baseline;
}

export function pulseCell(startedAt, now) {
  const cell = Math.floor((now - startedAt) / 80) * 2;
  return cell >= 0 && cell < LINE_WIDTH ? cell : undefined;
}

export function statusHeader({version, columns}) {
  const {currentVersion, latestVersion, canUpgrade, newerWithoutHarness} = version;
  const badge = canUpgrade || newerWithoutHarness ? ink('↑ ' + external(latestVersion), {role: 'warn', bold: true})
    : latestVersion != null ? ink('✓ latest', {role: 'ok'}) : ink('? latest unavailable', {role: 'muted'});
  return fitRow(row(ink('ARC', title), ' v' + external(currentVersion) + '  ', badge), Math.max(2, columns - 3));
}

export function settingRows({summary, installedCount, columns}) {
  if (installedCount === 0) return {lines: [], folded: row()};
  const {settings, mixed, unverified} = summary;
  const muted = {role: 'muted'};
  const fields = settings ? [
    ['Run mode', external(settings.runMode), external(settings.runMode), muted],
    ['Language', external(settings.language), external(settings.language), muted],
    ['Subagents', external(settings.subagents), external(settings.subagents) + ' subagents', muted],
  ] : [];
  if (mixed) fields.push(['Routing', external(mixed), 'Mixed', muted]);
  else if (unverified) fields.push(['Routing', 'unverified', 'unverified', {role: 'warn'}]);
  const fit = value => fitRow(value, Math.max(2, columns - 3));
  return {
    lines: fields.map(([label, value, , style]) => fit(row(ink(label.padEnd(12), muted), ink(value, style)))),
    folded: fit(row(...fields.map(([, , value, style], index) =>
      row(index ? ink(' · ', muted) : '', ink(value, style))))),
  };
}

function boxContents(state, packageVersion, samples) {
  const warn = {role: 'warn'}, error = {role: 'error'}, muted = {role: 'muted'};
  const server = state.status?.server;
  const port = server?.port ?? state.config?.port;
  const address = ink(port == null ? '  ' + DASH : '  127.0.0.1:' + external(port), muted);
  const stopped = ink('  ⚠ workflows stop', warn);
  if (state.setup !== 'ok') return {style: warn, contents: [ink('  ◌ NOT SET UP', warn), ink('  run Configure', warn)]};
  if (!state.enabled) return {style: warn, contents: [ink('  ○ OFF', muted), stopped, address]};
  if (!healthy(state)) return {style: error, contents: [
    row(ink('  ● NO RESPONSE ', error), sparkline(samples)),
    ink('  ' + external(state.reason).replaceAll('_', ' '), error), address, stopped,
  ]};
  const latency = state.latencyMs;
  const timing = shortenMap(Number.isFinite(latency) ? latency + ' ms' : DASH, 8);
  const timingRole = latency < 100 ? 'ok' : latency <= 500 ? 'warn' : 'error';
  const uptime = Number.isFinite(server?.uptimeMs) ? duration(server.uptimeMs) : DASH;
  const version = server?.packageVersion;
  const inFlight = activityOf(state)?.inFlight ?? 0;
  const fourth = version != null && packageVersion != null && version !== packageVersion
    ? ink('  ⚠ restart: v' + external(version) + ' running', warn)
    : inFlight > 0 ? ink('  ⟳ ' + external(inFlight) + (inFlight === 1 ? ' call' : ' calls') + ' in progress',
      {role: 'ok', fg: [45, 212, 191]}) : row();
  return {style: rule, contents: [
    row(ink('  ● ON  ', {role: 'ok'}), ink(pad(timing, 8), {role: timingRole}), sparkline(samples)),
    address, ink('  up ' + uptime + ' · v' + external(version), muted), fourth,
  ]};
}

function recentError(state, now) {
  if (state.setup !== 'ok') return undefined;
  const error = errorListOf(state)?.[0];
  const age = now - Date.parse(error?.at);
  return Number.isFinite(age) && age <= 3600000 ? error : undefined;
}

export function errorLine(state, {now, registry = installerRegistryOf(), horizontal}) {
  const indent = horizontal ? '  ' : '';
  if (state.setup === 'ok' && state.enabled && !healthy(state)) {
    return ink(indent + '⚠ Not responding · turn MCP off and on to restart', {role: 'warn'});
  }
  const error = recentError(state, now);
  if (!error) return row(' ');
  const {platform, tool, kind, at} = error;
  const label = external(platform ? platformLabel(platform, registry) : undefined);
  const reason = Object.hasOwn(errorLabels, kind) ? errorLabels[kind] : external(kind);
  return ink(indent + '⚠ ' + [label, external(tool), reason, relativeCall(at, now)].join(' · '),
    {role: 'error'});
}

export function recentErrorsValue(state, now) {
  if (state.setup !== 'ok' || !healthy(state)) return {text: DASH, tone: 'muted'};
  const errors = errorListOf(state) ?? [];
  return errors.length ? {text: errors.length + ' · newest ' + relativeCall(errors[0]?.at, now), tone: 'error'}
    : {text: 'none', tone: 'muted'};
}

function connection({runtime, mcp, status, state: label}, state, now) {
  const statusRole = dotRoles.get(label) ?? 'muted';
  const displayLabel = label === 'Available (auth unverified)' ? 'auth unverified'
    : label === 'Unsupported version' ? 'Unsupported CLI' : label;
  const none = {ch: '', join: '│', label: displayLabel, style: {role: 'muted'}, labelRole: 'muted'};
  const id = runtime.id;
  const registration = registrationsOf(state)[id]?.state;
  if (!isInstalled(status) || state.setup !== 'ok') return none;
  if (mcp?.supported === false || registration === 'unsupported') return {...none, label: 'not supported'};
  if (!state.enabled) return {...none, ch: '─', label: 'off'};

  const calls = activityOf(state)?.byPlatform?.[id];
  const used = calls?.calls > 0;
  const age = now - Date.parse(calls?.lastCallAt);
  const fresh = Number.isFinite(age) && age <= 60000;
  let link;
  switch (registration) {
    case 'registered':
      // Without an activity snapshot, a registered link has unknown usage.
      link = used || (!healthy(state) && !calls && !activityOf(state))
        ? {ch: '━', join: '┥', label: relativeCall(calls?.lastCallAt, now), style: fresh ? {role: 'ok'} : rule}
        : {ch: '┄', join: '┤', label: 'not used yet', style: {role: 'muted'}};
      break;
    case 'failed':
      link = {ch: '━', join: '┥', label: 'link failed', style: {role: 'error'}, failed: true};
      break;
    default:
      link = {ch: '╌', join: '┤', label: registration === 'user_entry' ? 'user entry' : 'not linked', style: {role: 'warn'}};
  }
  if (!healthy(state)) return {...link, broken: true, label: '', style: {role: 'error'}};
  if (label !== 'Available' && label !== 'Available (auth unverified)') {
    return {...link, label: displayLabel, labelRole: statusRole};
  }
  return link;
}

function linkLabel(link, warning, cells) {
  const suffix = warning ? ' ⚠' : '';
  return row(ink(shortenMap(external(link.label), cells - mapWidth(suffix)), link.labelRole ? {role: link.labelRole} : link.style),
    ink(suffix, {role: 'error'}));
}

function animation(link, id, {pulses, motion, now}) {
  if (!pulses || link.ch !== '━' || link.failed || link.broken) return {};
  return motion ? {cell: pulseCell(pulses.started.get(id), now)} : {flash: pulses.flash.has(id)};
}

function stroke(text, style, {cell, flash}, start = 0) {
  const index = cell - start;
  if (flash) return ink(text, pulse);
  if (!(index >= 0 && index < text.length)) return ink(text, style);
  return row(ink(text.slice(0, index), style), ink('●', pulse), ink(text.slice(index + 1), style));
}

function horizontalLink(link, warning, animation) {
  const join = ink(link.join, link.style);
  if (link.broken) {
    return row(ink(link.ch.repeat(12) + '╳' + link.ch.repeat(13), link.style), join);
  }
  if (link.ch === '─') return row(ink('─ '.repeat(11) + 'off ', link.style), join);
  const label = linkLabel(link, warning, link.ch ? 18 : 24);
  if (!link.ch) return row('  ', label, ' '.repeat(24 - mapWidth(label.text)), join);
  const count = LINE_WIDTH - 6 - mapWidth(label.text);
  const middle = Math.floor(count / 2);
  const front = link.failed ? link.ch.repeat(middle) + '╳' + link.ch.repeat(count - middle - 1) : link.ch.repeat(count);
  return row(stroke(front, link.style, animation), ' ', label, ' ',
    stroke(link.ch.repeat(4), link.style, animation, LINE_WIDTH - 4), join);
}

export function mapRows(input) {
  const {summary, packageVersion, samples = [], now, columns, fourthLine = true} = input;
  const platforms = summary.platforms;
  const hasInstalled = platforms.some(({status}) => isInstalled(status));
  const state = hasInstalled ? input.state : {setup: 'missing'};
  const {style, contents} = boxContents(state, packageVersion, samples);
  const error = recentError(state, now);
  const top = cells => {
    const heading = fitRow(row(ink('─ ', style), ink('ARC MCP', title), ' '), cells, shortenMap);
    return row(ink('╭', style), heading, ink('─'.repeat(cells - mapWidth(heading.text)) + '╮', style));
  };
  const bottom = cells => ink('╰' + '─'.repeat(cells) + '╯', style);
  const body = (index, cells = BOX_INNER) => {
    const content = fitRow(contents[index] ?? row(), cells, shortenMap);
    return row(content, ' '.repeat(cells - mapWidth(content.text)), ink('│', style));
  };
  const entries = platforms.map(platform => {
    const {runtime, state: label} = platform;
    const accent = platformAccent(runtime.id);
    const name = ink(shortenMap(external(runtime.label), 8), {role: accent.role, fg: accent.rgb});
    const absent = label === 'Not Available' || !hasInstalled;
    const glyph = absent ? '○' : label === 'Available (auth unverified)' ? '◌' : '●';
    const dot = ink(glyph, {role: absent ? 'muted' : dotRoles.get(label) ?? 'muted'});
    const link = connection(platform, state, now);
    const warning = error?.platform === runtime.id && !link.broken && link.ch !== '─';
    return {name, dot, link, warning, active: animation(link, runtime.id, input)};
  });

  if (columns >= NARROW_BELOW) {
    const platformRows = Array.from({length: Math.max(entries.length, 4)}, (_, index) => {
      const entry = entries[index];
      if (!entry) return row(' '.repeat(BOX_START - 2), ink('│', style));
      const {name, dot, link, warning, active} = entry;
      return row(name, ' '.repeat(8 - mapWidth(name.text)), dot, ' ', horizontalLink(link, warning, active));
    });
    const draw = (margin, inner) => {
      const indent = ' '.repeat(BOX_START - 2 + margin);
      return [row(indent, top(inner)), ...platformRows.map((platform, index) =>
        row(' '.repeat(margin), platform, body(index, inner))), row(indent, bottom(inner))];
    };
    let margin = 2, inner = BOX_INNER;
    let lines = draw(margin, inner);
    // The outer renderer charges an extra cell for each ellipsis. Reclaim the
    // common margin first, then tighten the box if a row still exceeds its budget.
    const limit = columns - 3;
    while (lines.some(line => width(line.text) > limit)) {
      if (margin) margin--;
      else inner--;
      lines = draw(margin, inner);
    }
    return lines;
  }
  const stem = entries.length ? ink('╰───┰' + '─'.repeat(23) + '╯', style) : bottom(BOX_INNER);
  return [top(BOX_INNER), ...Array.from({length: fourthLine ? 4 : 3}, (_, index) => row(ink('│', style), body(index))), stem,
    ...entries.map(({name, dot, link, warning, active}, index) => {
      const last = index === entries.length - 1;
      const branch = link.ch === '━' ? (last ? '┕' : '┝') : (last ? '└' : link.ch ? '├' : '│');
      const chars = link.broken || link.failed ? link.ch + '╳' + link.ch.repeat(2)
        : link.ch === '─' ? '─ ─ ' : link.ch ? link.ch.repeat(4) : '    ';
      return fitRow(row('    ', ink(branch, link.ch ? link.style : style),
        stroke(chars, link.style, active), ' ', dot, ' ', name, ' '.repeat(9 - mapWidth(name.text)),
        linkLabel(link, warning, link.ch ? 18 : 24)), Math.max(2, columns - 3));
    })].map(line => fitRow(line, Math.max(2, columns - 3)));
}

export function statusLayout(input, {columns, rows, choiceCount, noticeCount = 0}) {
  const {summary, state, version, now, registry} = input;
  const horizontal = columns >= NARROW_BELOW;
  const installedCount = summary.platforms.filter(({status}) => isInstalled(status)).length;
  const header = statusHeader({version, columns});
  const {lines, folded} = settingRows({summary, installedCount, columns});
  const error = fitRow(installedCount ? errorLine(state, {now, registry, horizontal}) : row(' '),
    Math.max(2, columns - 3));
  let map = mapRows({...input, columns});
  const available = rows - 2 - noticeCount - 4;
  const notes = wrapDetailRows(summary.notes, columns);
  const notesRoom = Math.min(2, notes.length);
  const spaceFor = settings => available - (map.length + settings.length + 3) - choiceCount;
  const spaced = [...lines, row()];
  const settings = spaceFor(spaced) >= notesRoom ? spaced
    : lines.length && spaceFor(lines) >= notesRoom ? lines : [folded];
  let room = spaceFor(settings);
  if (room < 0 && !horizontal) {
    map = mapRows({...input, columns, fourthLine: false});
    room = spaceFor(settings);
  }
  const visible = room <= 0 ? [] : notes.length <= room ? notes
    : [...notes.slice(0, room - 1), '… +' + (notes.length - room + 1) + ' more'];
  // The menu reserves one extra row for position and forces capacity to one.
  // After the information separator, that extra row can hold the sole choice
  // only when there is no position line to display.
  const minMenuRoom = Number(choiceCount > 1);
  if (available - (map.length + settings.length + 3 + visible.length) < minMenuRoom) {
    const compact = [header, mcpHomeLine(state, {now})];
    if (error.text.trim() && available - (compact.length + 2) >= minMenuRoom) compact.push(error);
    const extra = installedCount === 0 ? row(ink('◌ run Configure', {role: 'warn'})) : folded;
    if (extra.text && available - (compact.length + 2) >= choiceCount) compact.splice(1, 0, extra);
    return compact;
  }
  return [header, ...settings, ...map, error,
    ...visible.map(text => ({text: shorten(text, Math.max(2, columns - 3)), tone: 'note'}))];
}

export async function runStatusScreen({
  ui, context, api, registry = installerRegistryOf(context), statuses, installState, version, packageVersion,
  readState = readMcpState, initialState, motion = false, setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval, now = () => Date.now(),
}) {
  const summary = statusSummary(installState, statuses, registry, {version});
  const installed = statuses.some(isInstalled);
  const upgrade = version.canUpgrade ? ['Upgrade'] : [];
  const actions = installed ? ['MCP server', 'Recent errors', ...upgrade, 'Apply'] : upgrade;
  const gapAfterRow = installed ? (version.canUpgrade ? [1, 2] : [1]) : [];
  const actionKinds = actions.map(action => action === 'Upgrade' || action === 'Apply' ? 'confirm' : undefined);
  const read = () => readState({userHome: context.userHome, timeoutMs: 800});
  const pulses = createPulses();
  let cache, lastByPlatform, samples = [], wanted, failed, selected = installed ? 0 : actions.length, notice = [];
  const updateCache = state => {
    cache = state;
    if (healthy(state)) lastByPlatform = activityOf(state)?.byPlatform;
  };
  updateCache(installed ? initialState ?? await ui.busy(read, 'Loading') : {setup: 'missing'});
  const poll = () => startPoll({
    read, setInterval, clearInterval,
    onResult(state) {
      updateCache(state);
      samples = addSample(samples, state);
      trackCalls(pulses, state, now());
    },
  });
  const toggle = () => {
    wanted = !(wanted ?? cache.enabled);
    notice = [];
  };

  while (true) {
    let detailRows = [];
    const stop = installed ? poll() : undefined;
    let choice;
    try {
      choice = await ui.menu('Status', actions, {
        selected, backRow: true, gapAfterRow, actionKinds, fitRows: true, notice: () => notice,
        refreshMs: installed ? 1000 : undefined,
        titleDetails: () => cache.enabled ? {spinner: true, suffix: 'live · 1s', rule: true} : {rule: true},
        info: ({columns, rows}) => {
          // Only the link shapes use the last readable activity during an outage.
          const state = cache.health === 'not_responding' && lastByPlatform
            ? {...cache, status: {activity: {byPlatform: lastByPlatform}}} : cache;
          detailRows = statusLayout({state, summary, version, packageVersion, samples, pulses, motion, registry, now: now()}, {
            columns, rows, choiceCount: actions.length + 1, noticeCount: notice.length,
          });
          return detailRows.map(({text}) => text);
        },
        infoTones: index => detailRows[index]?.tone,
        infoSpans: index => detailRows[index]?.spans,
        formatRow: (label, {selected, frame}) => {
          if (label === 'MCP server') return label.padEnd(20) + arrowValue((wanted ?? cache.enabled) ? 'On' : 'Off', frame, actions[selected] === label);
          if (label === 'Recent errors') return label.padEnd(20) + recentErrorsValue(cache, now()).text;
          if (label === 'Upgrade') return label.padEnd(20) + external(version.currentVersion) + ' → ' + external(version.latestVersion);
          return label;
        },
        choiceSpans: index => {
          if (actions[index] !== 'Recent errors') return;
          const {text, tone} = recentErrorsValue(cache, now());
          return [{from: 20, to: 20 + text.length, role: tone}];
        },
        onHorizontal: installed ? ({selected}) => { if (actions[selected] === 'MCP server') toggle(); } : undefined,
      });
    } finally {
      stop?.();
    }
    const action = actions[choice];
    if (action === undefined) return;
    if (action === 'Upgrade') return 'upgrade';
    selected = choice;
    if (action === 'MCP server') {
      toggle();
      continue;
    }
    if (action === 'Recent errors') {
      await showRecentErrors({ui, getState: () => cache, startPoll: poll, now, registry});
      continue;
    }
    // A failed operation still saves `enabled`, so the saved value alone cannot tell that nothing is left to do.
    // Off with a setup may also be what a failure left before this screen was opened.
    if (wanted === undefined || (wanted === Boolean(cache.enabled) && wanted !== failed && (wanted || cache.setup !== 'ok'))) {
      notice = ['No changes to apply.'];
      continue;
    }

    notice = [];
    const kind = wanted ? 'on' : 'off';
    const targets = confirmTargets(kind, cache, statuses, context, registry);
    const {title, rows, compactRows, action: confirm} = mcpConfirmRows(kind, {targets, registry});
    if (await ui.menu(title, [confirm.label], {
      backRow: true, selected: 1, info: rows, actionKinds: [confirm.tone],
      titleDetails: () => ({rule: true}), infoTones: rows.map(row => row === sandboxWarning ? 'warn' : undefined),
      infoFallback: {info: compactRows, infoTones: compactRows.map(row => row === sandboxWarning ? 'warn' : undefined)},
    }) !== 0) continue;
    const operation = wanted ? api.enable : api.disable;
    const result = await ui.busy(async () => {
      const result = await operation(context);
      let state;
      try {
        state = await read();
      } catch {
        // Keep the operation result visible and let the next poll refresh the cache.
        return result;
      }
      updateCache(state);
      return result;
    });
    if (result.status === 'ok') wanted = failed = undefined;
    else {
      failed = wanted;
      await ui.page(title, result.rows);
    }
  }
}
