import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_INSTALLER_REGISTRY} from '../../lib/platforms/index.mjs';
import {cellWidth, renderScreen} from '../../lib/tui/render.mjs';
import {createTuiInterface} from '../../lib/tui/interface.mjs';
import {stateLabel, statusSummary} from '../../lib/tui/mode.mjs';
import {
  MAP_WIDTH, NARROW_BELOW, addSample, createPulses, errorLine, mapRows, pulseCell,
  recentErrorsValue, runStatusScreen, settingRows, sparkline, statusHeader, statusLayout, trackCalls,
} from '../../lib/tui/status.mjs';

const now = Date.parse('2026-12-14T14:14:00Z');
const at = seconds => new Date(now - seconds * 1000).toISOString();
const runtime = (id, label, extra = {}) => ({
  id, label, capabilities: {install: {state: 'verified'}}, auth: {kind: 'probe'},
  ...extra,
});
const platforms = ['Claude', 'Codex', 'Gemini', 'Grok'].map(label => {
  const id = label.toLowerCase(), installed = id !== 'gemini';
  return {runtime: runtime(id, label, {home: {resolve: ({userHome}) => userHome + '/.' + id}}),
    mcp: {supported: true, configFile: ({home}) => home + '/mcp.json'},
    status: {platform: id, state: installed ? 'installed' : 'absent'},
    state: installed ? 'Available' : 'Not Available'};
});
const registry = {byDisplayOrder: () => platforms, getPlatform: id => platforms.find(({runtime}) => runtime.id === id)};
const settings = {runMode: 'Supervised', language: 'Korean', subagents: '4'};
const summary = {platforms, settings, notes: [], mixed: null, unverified: false};
const version = {currentVersion: '0.9.2', latestVersion: '0.9.3', canUpgrade: true};
const latest = {...version, latestVersion: '0.9.2', canUpgrade: false};
const registrations = {
  claude: {state: 'registered'}, codex: {state: 'registered'},
  gemini: {state: 'not_installed'}, grok: {state: 'registered'},
};
const config = {port: 51790, registrations};
const error = {at: at(660), tool: 'arc_record', platform: 'codex', kind: 'runtime_error'};
const on = {setup: 'ok', enabled: true, health: 'ok', config, latencyMs: 3, status: {
  registrations, server: {port: 51790, uptimeMs: 8040000, packageVersion: '0.9.2'},
  activity: {inFlight: 1, recentErrors: [error], byPlatform: {
    claude: {calls: 128, lastCallAt: at(12)}, codex: {calls: 41, lastCallAt: at(180)},
  }},
}};
const off = {setup: 'ok', enabled: false, config};
const down = {setup: 'ok', enabled: true, health: 'error', reason: 'timeout', config, status: on.status};
const unset = {setup: 'missing'};
const quiet = {...on, status: {...on.status, activity: {...on.status.activity, inFlight: 0, recentErrors: []}}};
const recoveryHint = '⚠ Not responding · turn MCP off and on to restart';
const input = {state: on, summary, registry, version, packageVersion: '0.9.2', now, columns: 80, samples: [3, 9, 15]};
const width = text => [...text].reduce((sum, ch) => sum + cellWidth(ch), 0);
const displayedWidth = text => [...text].reduce((sum, ch) => sum + (ch === '…' || ch === '—' ? 1 : cellWidth(ch)), 0);
const style = (row, index) => row.spans.findLast(({from, to}) => from <= index && index < to);
const box = text => text.padEnd(27) + '│';
const top = '╭─ ARC MCP ─────────────────╮';
const bottom = '╰───────────────────────────╯';
const noLine = '  Not Available           │';
const liveClaude = '━━━━━━━━━━━━━ 12s ago ━━━━┥';
const liveGrok = '┄┄┄┄┄┄┄┄ not used yet ┄┄┄┄┤';
const offLine = '─ '.repeat(11) + 'off │';
const broken = (ch, join) => ch.repeat(12) + '╳' + ch.repeat(13) + join;
const line80 = (label, dot, line, body) => '    ' + label.padEnd(8) + dot + ' ' + line + box(body);

test('[map-80] §4-2 through §4-5 at the specified cell coordinates', () => {
  assert.equal(MAP_WIDTH, 67);
  assert.equal(NARROW_BELOW, 70);
  const cases = [
    [on, version, liveClaude, '━━━━━━━━━━━━ 3m ago ⚠ ━━━━┥', liveGrok,
      ['  ● ON  3 ms', '  127.0.0.1:51790', '  up 2h 14m · v0.9.2', '  ⟳ 1 call in progress'],
      '    ⚠ Codex · arc_record · runtime error · 11m ago'],
    [off, latest, offLine, offLine, offLine,
      ['  ○ OFF', '  ⚠ workflows stop', '  127.0.0.1:51790', ''], '   '],
    [down, latest, broken('━', '┥'), broken('━', '┥'), broken('┄', '┤'),
      ['  ● NO RESPONSE', '  timeout', '  127.0.0.1:51790', '  ⚠ workflows stop'], '    ' + recoveryHint],
    [quiet, latest, liveClaude, '━━━━━━━━━━━━━━ 3m ago ━━━━┥', liveGrok,
      ['  ● ON  3 ms', '  127.0.0.1:51790', '  up 2h 14m · v0.9.2', ''], '   '],
  ];
  for (const [state, version, claude, codex, grok, body, errorText] of cases) {
    const info = statusLayout({...input, state, version}, {columns: 80, rows: 24, choiceCount: 5, noticeCount: 0});
    const {text} = renderScreen({title: 'Status', titleDetails: {rule: true}, rows: info.map(row => row.text)}, {columns: 80, rows: 24});
    const actual = text.split('\n').slice(2, 14);
    if (state.enabled) actual[6] = actual[6].slice(0, 57) + ' '.repeat(10) + actual[6].slice(67);
    assert.deepEqual(actual, [
      '  ' + (version.canUpgrade ? 'ARC v0.9.2  ↑ 0.9.3' : 'ARC v0.9.2  ✓ latest'), '  Run mode    Supervised', '  Language    Korean', '  Subagents   4', '  ', ' '.repeat(40) + top,
      line80('Claude', '●', claude, body[0]), line80('Codex', '●', codex, body[1]),
      line80('Gemini', '○', noLine, body[2]), line80('Grok', '●', grok, body[3]),
      ' '.repeat(40) + bottom, errorText,
    ]);
    assert.ok(info.slice(5, 11).every(row => width(row.text) <= 67 && width(row.text) <= 77));
  }
});

test('[map-60] three box rows and final branch variants', () => {
  const rows = mapRows({...input, columns: 60, fourthLine: false}).map(row => row.text);
  assert.deepEqual(rows, [
    top, '│' + box('  ● ON  3 ms    ·······▁▂▃'), '│' + box('  127.0.0.1:51790'),
    '│' + box('  up 2h 14m · v0.9.2'), '╰───┰───────────────────────╯',
    '    ┝━━━━ ● Claude   12s ago', '    ┝━━━━ ● Codex    3m ago ⚠',
    '    │     ○ Gemini   Not Available', '    └┄┄┄┄ ● Grok     not used yet',
  ]);
  for (const [platform, prefix] of [[platforms[0], '    ┕━━━━'], [platforms[2], '    └    ']]) {
    const next = mapRows({...input, columns: 60, summary: {...summary, platforms: [platforms[1], platform]}});
    assert.ok(next.at(-1).text.startsWith(prefix));
  }
});

test('[dot] State vocabulary and dot roles', () => {
  for (const [state, dot, role] of [
    ['Available', '●', 'ok'], ['Available (auth unverified)', '◌', 'warn'],
    ['Incomplete', '●', 'warn'], ['Unsupported version', '●', 'warn'],
    ['Not verified', '●', 'warn'], ['Unauthorized', '●', 'error'], ['Not Available', '○', 'muted'],
  ]) {
    const fixture = {...summary, platforms: [{...platforms[0], state}]};
    for (const [columns, rowIndex, dotIndex] of [[80, 1, 10], [60, 6, 10]]) {
      const row = mapRows({...input, summary: fixture, columns})[rowIndex];
      assert.equal(row.text[dotIndex], dot);
      assert.equal(style(row, dotIndex).role, role);
    }
  }
  const absent = {...platforms[2], state: 'Available (auth unverified)'};
  const fixture = {...summary, platforms: [absent]};
  for (const [columns, rowIndex] of [[80, 1], [60, 6]]) {
    const row = mapRows({...input, summary: fixture, columns})[rowIndex];
    assert.equal(row.text[10], '○');
    assert.equal(style(row, 10).role, 'muted');
  }
  assert.equal(stateLabel({...platforms[0].status, authentication: {authStatus: 'unauthorized'}}, platforms[0].runtime), 'Unauthorized');
});

test('[line] registration, state label precedence and segment colors', () => {
  const cases = [
    ['registered', 'Available', '━', '12s ago', '┥', 'ok', 12],
    ['registered', 'Available', '━', '3m ago', '┥', 'rule', 180],
    ['registered', 'Available (auth unverified)', '┄', 'not used yet', '┤', 'muted'],
    ['not_registered', 'Available', '╌', 'not linked', '┤', 'warn'],
    ['not_installed', 'Available', '╌', 'not linked', '┤', 'warn'],
    ['user_entry', 'Available', '╌', 'user entry', '┤', 'warn'],
    ['failed', 'Available', '━', 'link failed', '┥', 'error'],
    ['unsupported', 'Available', '', 'not supported', '│', 'muted'],
    ['registered', 'Unsupported version', '━', 'Unsupported CLI', '┥', 'ok', 12],
    ['registered', 'Unauthorized', '━', 'Unauthorized', '┥', 'ok', 12],
  ];
  for (const [registration, state, ch, label, join, role, age] of cases) {
    const status = {...on.status, registrations: {claude: {state: registration}},
      activity: {byPlatform: {claude: age ? {calls: 1, lastCallAt: at(age)} : {calls: 0}}}};
    const row = mapRows({...input, state: {...on, status},
      summary: {...summary, platforms: [{...platforms[0], state}]}})[1];
    const count = 20 - displayedWidth(label);
    const front = registration === 'failed' ? '━'.repeat(Math.floor(count / 2)) + '╳' +
      '━'.repeat(count - Math.floor(count / 2) - 1) : ch.repeat(count);
    const expected = ch ? front + ' ' + label + ' ' + ch.repeat(4) : ('  ' + label).padEnd(26);
    const dot = state === 'Available (auth unverified)' ? '◌' : '●';
    assert.ok(row.text.startsWith('  Claude  ' + dot + ' ' + expected + join), row.text);
    assert.equal(style(row, ch ? 12 : 14).role, role);
    if (role === 'rule') assert.deepEqual(style(row, 12).fg, [36, 140, 106]);
  }
  const unsupported = {...platforms[0], mcp: {supported: false}};
  assert.match(mapRows({...input, summary: {...summary, platforms: [unsupported]}})[1].text, /not supported +│/);
  assert.match(mapRows({...input, state: unset})[1].text, /Available +│/);
});

test('[error] recent warning, labels and invalid or future timestamps', () => {
  for (const age of [3540, 3660, NaN, -1]) {
    const recentErrors = [{...error, at: Number.isNaN(age) ? 'invalid' : at(age), kind: 'client_disconnected'}];
    const state = {...on, status: {...on.status, activity: {...on.status.activity, recentErrors}}};
    const visible = age <= 3600;
    assert.equal(mapRows({...input, state})[2].text.includes(' ⚠'), visible);
    assert.equal(errorLine(state, {now, registry, horizontal: true}).text,
      visible ? '  ⚠ Codex · arc_record · timeout · ' + (age < 0 ? '0s' : '59m') + ' ago' : ' ');
    assert.equal(recentErrorsValue(state, now).tone, 'error');
  }
  assert.deepEqual(recentErrorsValue(quiet, now), {text: 'none', tone: 'muted'});
  assert.deepEqual(recentErrorsValue(off, now), {text: '—', tone: 'muted'});
  const state = structuredClone(on);
  state.status.activity.byPlatform.claude.lastCallAt = 'invalid';
  state.status.activity.byPlatform.codex.lastCallAt = at(-1);
  assert.match(mapRows({...input, state})[1].text, / — /);
  assert.match(mapRows({...input, state})[2].text, / 0s ago ⚠ /);
});

test('[box] four states, latency colors and restart precedence', () => {
  for (const [latencyMs, role] of [[99, 'ok'], [100, 'warn'], [500, 'warn'], [501, 'error']]) {
    const row = mapRows({...input, state: {...on, latencyMs}})[1];
    assert.equal(style(row, row.text.indexOf(String(latencyMs))).role, role);
  }
  assert.match(mapRows({...input, packageVersion: '0.9.3'})[4].text, /⚠ restart: v0\.9\.2 running/);
  assert.match(mapRows({...input, state: {...down, reason: 'connection_refused'}})[2].text, /connection refused/);
  assert.match(mapRows({...input, state: unset})[1].text, /◌ NOT SET UP/);
  assert.match(mapRows({...input, state: unset})[2].text, /run Configure/);
  assert.match(mapRows({...input, summary: {...summary, platforms: [platforms[2]]}})[1].text, /◌ NOT SET UP/);
});

test('[spark] fixed width, scale, failure and window', () => {
  assert.equal(sparkline([]).text, '··········');
  assert.equal(sparkline([3, 9, 15]).text, '·······▁▂▃');
  const line = sparkline([50, 100, 'fail']);
  assert.equal(line.text, '·······▄█╳');
  assert.equal(style(line, 9).role, 'error');
  const samples = Array.from({length: 10}, (_, i) => i);
  assert.deepEqual(addSample(samples, on), [...samples.slice(1), 3]);
  assert.deepEqual(addSample([], down), ['fail']);
  assert.deepEqual(addSample(samples, off), samples);
  assert.deepEqual(addSample(samples, unset), samples);
  assert.equal(samples[0], 0);
});

test('[pulse] start, move, preserve labels, restart and ignore decreases', () => {
  const pulses = createPulses();
  const updated = structuredClone(on);
  const calls = updated.status.activity.byPlatform.claude;
  trackCalls(pulses, updated, now);
  assert.equal(pulses.started.size, 0);
  calls.calls++;
  trackCalls(pulses, updated, now);
  assert.equal(pulses.started.get('claude'), now);
  assert.equal(pulseCell(0, 0), 0);
  assert.equal(pulseCell(0, 80), 2);
  assert.equal(pulseCell(0, 1040), undefined);
  const row = mapRows({...input, pulses, motion: true, now: now + 80})[1];
  assert.equal(row.text[14], '●');
  assert.deepEqual(style(row, 14).fg, [240, 255, 248]);
  assert.equal(style(row, 14).bold, true);
  assert.match(mapRows({...input, pulses, motion: true, now: now + 560})[1].text, /━ 12s ago ━/);
  calls.calls++;
  trackCalls(pulses, updated, now + 640);
  assert.equal(pulses.started.get('claude'), now + 640);
  calls.calls = 0;
  trackCalls(pulses, updated, now + 1000);
  assert.equal(pulses.started.get('claude'), now + 640);
  assert.equal(pulses.flash.size, 0);
});

test('[pulse-static] only the flashed stroke brightens until the next poll', () => {
  const pulses = createPulses(), updated = structuredClone(on);
  trackCalls(pulses, updated, now);
  updated.status.activity.byPlatform.claude.calls++;
  trackCalls(pulses, updated, now);
  const row = mapRows({...input, pulses, motion: false})[1];
  for (const index of [12, 37]) assert.deepEqual(style(row, index).fg, [240, 255, 248]);
  assert.equal(row.text[12], '━');
  assert.notDeepEqual(style(row, 25)?.fg, [240, 255, 248]);
  trackCalls(pulses, updated, now);
  assert.notDeepEqual(style(mapRows({...input, pulses, motion: false})[1], 12).fg, [240, 255, 248]);
});

test('[header] shows only the version and badge', () => {
  for (const [version, badge, role] of [
    [input.version, '↑ 0.9.3', 'warn'], [latest, '✓ latest', 'ok'],
    [{...latest, latestVersion: null}, '? latest unavailable', 'muted'],
  ]) {
    const row = statusHeader({version, columns: 80});
    assert.equal(row.text, 'ARC v0.9.2  ' + badge);
    assert.equal(style(row, row.text.indexOf(badge)).role, role);
  }
});

test('[layout] wrapping and Notes are budgeted before dropping the fourth box row', () => {
  const data = {...input, summary: {...summary, notes: ['• A', '• B', '• C']}};
  const layout = rows => statusLayout(data, {columns: 60, rows, choiceCount: 5, noticeCount: 0});
  assert.equal(layout(28).at(-1).text, '• C');
  assert.equal(layout(26).at(-1).text, '… +3 more');
  assert.ok(layout(25).some(row => row.text.includes('call in progress')));
  assert.ok(!layout(24).some(row => row.text.includes('call in progress')));
});

test('[geometry] five platforms and escaped, cell-truncated external text', () => {
  const extra = {...platforms[0], runtime: runtime('zeta', '漢字漢字\x1bABCDE')};
  const rows = mapRows({...input, columns: 70, summary: {...summary, platforms: [...platforms, extra]}});
  assert.equal(rows.length, 7);
  assert.ok(rows.every(row => displayedWidth(row.text) <= 67));
  assert.match(rows[5].text, /漢字漢… ●/);
  const escaped = {...extra, runtime: runtime('eta', 'X\x1b')};
  assert.match(mapRows({...input, summary: {...summary, platforms: [escaped]}})[1].text, /X\\x1b/);
  const state = structuredClone(on);
  state.status.activity.recentErrors[0].tool = 'bad\rtool';
  assert.match(errorLine(state, {now, registry}).text, /bad\\x0dtool/);
});

test('[summary] display order, settings, diagnostics and version note', () => {
  const grok = runtime('grok', 'Grok', {auth: {kind: 'none'}, cli: {supportedVersions: '1.0.0'}});
  const registry = {byDisplayOrder: () => [...platforms.slice(0, 3), {runtime: grok}]};
  const shared = {language: 'ko', limits: {max_concurrent_subagents: 4}};
  const statuses = [
    {platform: 'codex', state: 'installed', settings: {...shared, runMode: 'full-auto'}},
    {platform: 'claude', state: 'installed', settings: {...shared, runMode: 'supervised'}},
    {platform: 'gemini', state: 'incomplete', settings: {...shared, language: 'en'}},
    {platform: 'grok', state: 'installed', cliVersion: {version: '1.0.0'},
      diagnostics: [{message: 'GROK_HOME is not verified'}]},
  ];
  const result = statusSummary({mode: 'unverified'}, statuses, registry,
    {version: {...latest, latestVersion: null, message: 'offline'}});
  assert.deepEqual(result.platforms.map(({runtime}) => runtime.id), ['claude', 'codex', 'gemini', 'grok']);
  assert.deepEqual(result.settings, {runMode: 'mixed', language: 'Korean', subagents: '4'});
  assert.deepEqual(result.notes, ['• GROK_HOME is not verified (Grok)', '• offline']);
  assert.equal(result.unverified, true);
  assert.equal(result.mixed, null);
  assert.equal(statusSummary({mode: 'standalone'}, [], registry).settings, null);
});

test('[F1] polls without activity clear flash and preserve the last call baseline', () => {
  const snapshot = calls => ({...on, status: {...on.status, activity: {byPlatform: {claude: {calls}}}}});
  for (const unavailable of [off, {...down, status: undefined}]) {
    const pulses = createPulses();
    trackCalls(pulses, snapshot(5), now);
    trackCalls(pulses, unavailable, now + 1000);
    trackCalls(pulses, snapshot(5), now + 2000);
    assert.equal(pulses.started.size, 0);
    trackCalls(pulses, snapshot(6), now + 3000);
    assert.equal(pulses.started.get('claude'), now + 3000);
    assert.ok(pulses.flash.has('claude'));
    trackCalls(pulses, unavailable, now + 4000);
    assert.equal(pulses.flash.size, 0);
    trackCalls(pulses, snapshot(3), now + 5000);
    assert.equal(pulses.baseline.get('claude'), 3);
    assert.equal(pulses.started.get('claude'), now + 3000);
  }
  const first = createPulses();
  trackCalls(first, {...down, status: undefined}, now);
  assert.equal(first.baseline, undefined);
  trackCalls(first, snapshot(5), now + 1000);
  assert.equal(first.started.size, 0);
});

test('[F2] map box edges stay aligned with single-cell ellipses at 70, 71 and 80 columns', () => {
  const grok = {...platforms[3], runtime: runtime('grok', 'Grok with long name'), state: 'Available (auth unverified)'};
  const codex = {...platforms[1], state: 'Unsupported version'};
  const fixture = {...summary, platforms: [platforms[0], codex, platforms[2], grok]};
  for (const columns of [70, 71, 80]) for (const state of [unset, quiet]) {
    const rows = mapRows({...input, state, summary: fixture, columns}).map(row => row.text);
    assert.ok(rows.some(line => line.includes('…')));
    const {text} = renderScreen({title: 'Status', rows}, {columns, rows: 24});
    const rendered = text.split('\n').slice(1, 1 + rows.length);
    for (const [lines, indent] of [[rows, 0], [rendered, 2]]) {
      const left = displayedWidth(lines[0].split('╭')[0]);
      const right = displayedWidth(lines[0]) - 1;
      assert.ok(left >= 36 + indent);
      assert.ok(right <= 66 + indent);
      for (const line of lines) {
        assert.match(line, /[╮│╯]$/);
        assert.equal(displayedWidth(line.slice(0, line.search(/[╭┥┤│╰]/))), left, line);
        assert.equal(displayedWidth(line) - 1, right, line);
      }
    }
    assert.ok(rows.every(line => width(line) <= columns - 3));
    assert.equal(displayedWidth(rows[4].split('◌')[0].trimStart()), 8);
    assert.match(rows[4], /Grok wi…/);
    assert.match(state === unset ? rows[4] : rows[2], state === unset ? /auth unverified/ : /Unsupported CLI/);
  }
});

const context = {userHome: '/fixture', env: {}};
const statuses = platforms.map(({status}) => status.state === 'installed' ? {...status,
  settings: {runMode: 'supervised', language: 'ko', limits: {max_concurrent_subagents: 4}},
} : status);
const back = {name: 'up'};
const enter = {name: 'enter'};
const outage = {setup: 'ok', enabled: true, health: 'not_responding', reason: 'timeout', config};

function runner(overrides = {}) {
  let timer, starts = 0, stops = 0;
  const options = {
    context, registry, statuses, installState: {mode: 'verified'}, version, packageVersion: '0.9.2',
    initialState: on, readState: async () => on, now: () => now, api: {},
    setInterval(callback, ms) {
      assert.equal(ms, 1000);
      assert.equal(timer, undefined);
      timer = callback;
      return ++starts;
    },
    clearInterval(id) {
      assert.equal(id, starts);
      assert.ok(timer);
      timer = undefined;
      stops++;
    },
    ...overrides,
  };
  return {options, tick: () => timer(), active: () => !!timer, counts: () => [starts, stops]};
}

async function renderedStatus(f, events, columns = 80) {
  const viewport = {columns, rows: 24};
  const screens = [];
  f.options.ui = createTuiInterface({
    viewport: () => viewport,
    render(model) {
      const screen = renderScreen(model, viewport);
      screens.push(screen);
      return screen;
    },
    nextEvent: async () => events.shift() ?? {name: 'eof'},
  });
  const result = await runStatusScreen(f.options);
  return {screens, result};
}

test('[FR1-C1] incomplete installs offer Upgrade with Back selected and no MCP work', async () => {
  for (const [release, events, expected] of [
    [latest, [enter], undefined],
    [version, [enter], undefined],
    [version, [back, {name: 'left'}, {name: 'right'}, enter], 'upgrade'],
  ]) {
    const f = runner({
      version: release,
      statuses: statuses.map(status => ({...status, state: 'incomplete'})),
      initialState: undefined,
      readState: () => assert.fail('unexpected MCP state read'),
    });
    const {screens, result} = await renderedStatus(f, events);
    const first = screens[0].text.split('\n').map(line => line.trimEnd()).join('\n');
    assert.match(first, /^> Back$/m);
    if (release.canUpgrade) assert.match(first, /^  Upgrade +0\.9\.2 → 0\.9\.3\n> Back$/m);
    else assert.doesNotMatch(first, /Upgrade/);
    for (const {text} of screens) assert.doesNotMatch(text, /MCP server|Recent errors|Apply/);
    if (expected) assert.match(screens.at(-1).text, /^> Upgrade +0\.9\.2 → 0\.9\.3 *$/m);
    assert.equal(result, expected);
    assert.deepEqual(f.counts(), [0, 0]);
  }
});

test('[FR1-C2] real installer registry displays unregistered Grok as muted not supported', async () => {
  const f = runner({
    registry: DEFAULT_INSTALLER_REGISTRY,
    statuses: [{platform: 'grok', state: 'installed'}],
    initialState: {...on, status: {...on.status, registrations: {}}, config: {port: config.port, registrations: {}}},
  });
  const {screens: [screen]} = await renderedStatus(f, [back, enter]);
  const lines = screen.text.split('\n');
  const index = lines.findIndex(line => /Grok.*not supported/.test(line));
  assert.ok(index >= 0, screen.text);
  const from = lines[index].indexOf('not supported');
  assert.ok(screen.styles.find(style => style.line === index)?.runs.some(run =>
    run.role === 'muted' && run.from <= from && run.to >= from + 'not supported'.length));
});

test('[FR1] off without a port keeps the right box border aligned', async () => {
  const f = runner({initialState: {...off, config: {registrations}}});
  const {screens: [screen]} = await renderedStatus(f, [back, enter]);
  const lines = screen.text.split('\n');
  const top = lines.find(line => line.includes('╭─ ARC MCP'));
  const address = lines.find(line => /— +│$/.test(line));
  assert.ok(address, screen.text);
  assert.equal(displayedWidth(address), displayedWidth(top));
});

test('[FR1-C3] Full Auto is visible and all lines fit at 40 columns', async () => {
  const f = runner({statuses: statuses.map(status => status.settings
    ? {...status, settings: {...status.settings, runMode: 'full-auto'}} : status)});
  const {screens: [screen]} = await renderedStatus(f, [back, enter], 40);
  assert.match(screen.text, /Full Auto/);
  assert.ok(screen.text.split('\n').every(line => width(line) <= 40));
});

test('[rows] choice order, gaps, default selection and Back-only mode', async () => {
  for (const [release, list, actions, gaps] of [
    [version, statuses, ['MCP server', 'Recent errors', 'Upgrade', 'Apply'], [1, 2]],
    [latest, statuses, ['MCP server', 'Recent errors', 'Apply'], [1]],
    [latest, statuses.map(status => ({...status, state: 'absent'})), [], []],
  ]) {
    const f = runner({version: release, statuses: list, initialState: actions.length ? on : undefined,
      readState: () => assert.fail('unexpected read')});
    f.options.ui = {menu(title, rows, options) {
      assert.equal(title, 'Status');
      assert.deepEqual(rows, actions);
      assert.deepEqual(options.gapAfterRow, gaps);
      assert.equal(options.selected, 0);
      assert.equal(options.backRow, true);
      assert.equal(f.active(), actions.length > 0);
      if (!actions.length) {
        const info = options.info({columns: 80, rows: 24});
        assert.match(info.join('\n'), /NOT SET UP[\s\S]*run Configure/);
        assert.match(info[0], /^ARC v[\d.]+ +✓ latest$/);
        assert.ok(!info.some(line => line.startsWith('Run mode')));
        assert.deepEqual(options.titleDetails(), {rule: true});
      } else {
        assert.deepEqual(options.actionKinds, actions.map(row => ['Upgrade', 'Apply'].includes(row) ? 'confirm' : undefined));
        assert.deepEqual(options.choiceSpans(1).map(({from, role}) => [from, role]), [[20, 'error']]);
      }
      return rows.length;
    }};
    await runStatusScreen(f.options);
    assert.deepEqual(f.counts(), actions.length ? [1, 1] : [0, 0]);
  }
});

test('[poll] skips overlap and rejected reads, polls off and ignores completion after Esc', async () => {
  let calls = 0, resolveRead;
  const home = Object.assign(new Error('Return home'), {code: 'ARC_TUI_HOME'});
  const f = runner({initialState: off, readState: ({timeoutMs, userHome}) => {
    assert.equal(timeoutMs, 800);
    assert.equal(userHome, context.userHome);
    calls++;
    if (calls === 2) throw new Error('rejected read');
    return new Promise(resolve => { resolveRead = resolve; });
  }});
  let pending;
  f.options.ui = {async menu(_title, _rows, options) {
    const draw = () => options.info({columns: 80, rows: 24}).join('\n');
    const before = draw();
    assert.match(before, /○ OFF/);
    const first = f.tick();
    await f.tick();
    assert.equal(calls, 1);
    assert.equal(draw(), before);
    resolveRead(on);
    await first;
    const after = draw();
    assert.match(after, /·········▁/);
    await f.tick();
    assert.equal(draw(), after);
    pending = f.tick();
    await Promise.resolve();
    throw home;
  }};
  await assert.rejects(runStatusScreen(f.options), error => error === home);
  resolveRead(outage);
  await pending;
  assert.deepEqual(f.counts(), [1, 1]);
});

test('[spark/pulse/outage] samples and call baseline survive errors and reset on re-entry', async () => {
  for (const motion of [false, true]) {
    let time = now;
    const called = calls => ({...on, status: {...on.status, activity: {...on.status.activity,
      byPlatform: {...on.status.activity.byPlatform, claude: {calls, lastCallAt: at(12)}},
    }}});
    const pollStates = [on, called(129), outage, called(130)];
    const f = runner({motion, now: () => time, readState: async () => pollStates.shift()});
    let menus = 0;
    f.options.ui = {async menu(title, _rows, options) {
      const draw = () => options.info({columns: 80, rows: 24});
      const flash = () => options.infoSpans(6).some(span => span.fg?.join() === '240,255,248');
      if (title === 'Recent errors') {
        assert.match(draw().join('\n'), /arc_record/);
        assert.ok(f.active());
        await f.tick();
        assert.match(draw().join('\n'), /not responding/);
        return 0;
      }
      const first = draw();
      if (++menus === 1) {
        assert.match(first[6], /··········/);
        await f.tick();
        draw();
        assert.equal(flash(), false);
        await f.tick();
        const increased = draw();
        assert.equal(flash(), true);
        assert.equal(increased[6].includes('●━'), motion);
        if (motion) {
          time += 80;
          assert.match(draw()[6], /━━●━/);
        }
        return 1;
      }
      if (menus === 2) {
        assert.equal(options.selected, 1);
        assert.match(first[6], /·······▁▁╳/);
        assert.match(first[6], new RegExp(broken('━', '┥')));
        assert.match(first[9], new RegExp(broken('┄', '┤')));
        assert.doesNotMatch(first.join('\n'), /arc_record|call in progress/);
        assert.match(options.formatRow('Recent errors', {}), /—$/);
        await f.tick();
        draw();
        assert.equal(flash(), true);
      } else {
        assert.match(first[6], /··········/);
        assert.equal(flash(), false);
      }
      return 4;
    }};
    await runStatusScreen(f.options);
    await runStatusScreen(f.options);
    assert.deepEqual(f.counts(), [4, 4]);
  }
});

test('[outage] first read without activity keeps unknown registered lines solid', async () => {
  const f = runner({initialState: outage});
  f.options.ui = {menu(_title, rows, options) {
    assert.match(options.info({columns: 80, rows: 24})[9], new RegExp(broken('━', '┥')));
    return rows.length;
  }};
  await runStatusScreen(f.options);
});

test('[apply/errors] confirms changes, preserves local state and shows failures', async () => {
  let calls = 0, menus = 0, cache = on;
  const results = [{status: 'error', rows: ['failed']}, {status: 'ok'}];
  const f = runner({version: latest, readState: async () => cache, api: {
    disable: async ctx => {
      assert.equal(ctx, context);
      calls++;
      const result = results.shift();
      if (result.status === 'ok') cache = off;
      return result;
    },
    enable: async () => {
      calls++;
      cache = on;
      return {status: 'ok'};
    },
  }});
  const choices = [2, 1, 0, 2, 1, 2, 0, 2, 0, 0, 2, 0, 3];
  f.options.ui = {
    menu(title, _rows, options) {
      const index = menus++;
      if (title === 'Recent errors') {
        assert.ok(f.active());
      } else if (title !== 'Status') {
        assert.equal(f.active(), false);
        assert.equal(calls, index === 4 || index === 6 ? 0 : index === 8 ? 1 : 2);
        assert.equal(options.selected, 1);
        if (index !== 11) assert.equal(options.info.at(-1),
          'ARC workflows stop while MCP is off.');
      } else {
        if (index === 1 || index === 3) assert.deepEqual(options.notice(), ['No changes to apply.']);
        if (index === 3) {
          assert.equal(options.selected, 1);
          options.onHorizontal({selected: 1});
          assert.match(options.formatRow('MCP server', {}), /On/);
          options.onHorizontal({selected: 0});
          assert.match(options.formatRow('MCP server', {}), /Off/);
          assert.deepEqual(options.notice(), []);
        }
        if ([5, 7, 9].includes(index)) assert.match(options.formatRow('MCP server', {}), /Off/);
        if (index === 12) assert.match(options.formatRow('MCP server', {}), /On/);
      }
      return choices[index];
    },
    busy(operation) {
      assert.equal(f.active(), false);
      return operation();
    },
    page(_title, rows) {
      assert.equal(f.active(), false);
      assert.deepEqual(rows, ['failed']);
    },
  };
  await runStatusScreen(f.options);
  assert.equal(menus, choices.length);
  assert.equal(calls, 3);
});

test('[upgrade] returns upgrade after stopping poll', async () => {
  const f = runner();
  f.options.ui = {menu: () => 2};
  assert.equal(await runStatusScreen(f.options), 'upgrade');
  assert.deepEqual(f.counts(), [1, 1]);
});

test('[LD1] first Status state read uses Loading before polling starts', async () => {
  let busy = false, reads = 0;
  const f = runner({initialState: undefined, async readState() {
    assert.equal(busy, true);
    assert.equal(f.active(), false);
    reads++;
    return on;
  }});
  f.options.ui = {async busy(operation, title) {
    assert.equal(title, 'Loading');
    busy = true;
    const state = await operation();
    busy = false;
    return state;
  }, menu() {
    assert.equal(reads, 1);
    assert.equal(busy, false);
    assert.equal(f.active(), true);
    return null;
  }};
  await runStatusScreen(f.options);
  assert.equal(reads, 1);
});

for (const columns of [80, 60]) test(`[LD1] recovery hint at ${columns} columns`, async t => {
  const viewport = {columns, rows: 24};
  const render = async (initialState, list = statuses) => {
    const f = runner({initialState, statuses: list});
    let screen;
    f.options.ui = createTuiInterface({
      viewport: () => viewport,
      render(model) {
        screen = renderScreen(model, viewport);
        return screen;
      },
      nextEvent: async () => ({name: 'escape'}),
    });
    await assert.rejects(runStatusScreen(f.options), {code: 'ARC_TUI_HOME'});
    return screen;
  };
  const screen = await render(outage);
  const lines = screen.text.split('\n');
  const hint = ' '.repeat(columns === 80 ? 4 : 2) + recoveryHint;
  const index = lines.indexOf(hint);
  assert.ok(index >= 0, screen.text);
  assert.ok(width(hint) <= columns);
  assert.ok(screen.styles.find(style => style.line === index)?.runs.some(run => run.role === 'warn'));
  for (const state of [on, quiet, off, unset]) {
    const {text} = await render(state);
    assert.ok(!text.includes(recoveryHint));
    assert.equal(text.split('\n').length, lines.length);
  }
  const absent = await render(outage, statuses.map(status => ({...status, state: 'absent'})));
  assert.ok(!absent.text.includes(recoveryHint));
  t.diagnostic(screen.text);
});

test('[SM1-C1] low Status keeps each selected action and its scroll position visible', async () => {
  const failures = [];
  for (const columns of [60, 80]) for (let rows = 12; rows <= 30; rows++) {
    const viewport = {columns, rows};
    for (const [scene, initialState] of Object.entries({on: quiet, off, down: outage, errors: on, missing: unset})) {
      for (const release of [version, latest]) for (const withNotice of [false, true]) {
        const actions = ['MCP server', 'Recent errors', ...(release.canUpgrade ? ['Upgrade'] : []), 'Apply', 'Back'];
        const count = actions.length;
        const f = runner({initialState, version: release});
        const move = length => Array.from({length}, () => ({name: 'down'}));
        const events = [...(withNotice ? [...move(count - 2), enter] : []), ...move(count - 1), {name: 'escape'}];
        // Open the notice with Apply before shrinking the terminal.
        let current = withNotice ? {...viewport, rows: 40} : viewport;
        const seen = new Set();
        f.options.ui = createTuiInterface({
          viewport: () => current,
          render(screen) {
            if (current !== viewport) return renderScreen(screen, current);
            const result = renderScreen(screen, viewport);
            const label = actions.find(action => screen.rows[screen.selected]?.startsWith(action));
            const selection = actions.indexOf(label);
            const key = columns + 'x' + rows + ' ' + scene + ' upgrade=' + release.canUpgrade +
              ' notice=' + withNotice + ' ' + label;
            const visible = result.text.split('\n');
            assert.equal(visible.some(line => line.trim() === 'No changes to apply.'), withNotice, key);
            const menuCount = screen.rows.filter(row => actions.some(action => row.startsWith(action))).length;
            if (selection < 0 || !result.selectionEnabled || !visible.some(line => line.startsWith('> ' + label))) {
              failures.push(key + ' selected row hidden');
            }
            if (menuCount < count) {
              const first = Math.max(0, Math.min(selection - menuCount + 1, count - menuCount));
              const position = (first + 1) + '-' + (first + menuCount) + '/' + count;
              if (!visible.includes(position)) failures.push(key + ' position ' + position + ' hidden');
            }
            seen.add(label);
            return result;
          },
          nextEvent: async () => {
            const event = events.shift() ?? {name: 'eof'};
            if (event === enter) current = viewport;
            return event;
          },
        });
        await assert.rejects(runStatusScreen(f.options), {code: 'ARC_TUI_HOME'});
        assert.deepEqual([...seen].sort(), [...actions].sort());
      }
    }
  }
  assert.equal(failures.length, 0, failures.slice(0, 12).join('\n'));
});

for (const [columns, rows] of [[80, 24], [60, 24], [60, 20]]) test(`[layout-${columns}x${rows}] full Status screen`, async t => {
  const viewport = {columns, rows};
  const f = runner();
  const screens = [];
  const events = [back, enter];
  f.options.ui = createTuiInterface({
    viewport: () => viewport,
    render(screen) {
      const result = renderScreen(screen, viewport);
      screens.push(result.text);
      return result;
    },
    nextEvent: async () => events.shift() ?? {name: 'eof'},
  });
  await runStatusScreen(f.options);
  const horizontal = columns === 80;
  const title = horizontal ? '⠋ Status                                                              live · 1s'
    : '⠋ Status                                          live · 1s';
  const titleRule = '──────────────────────────────────────';
  const bottomRule = horizontal ? '───────────────────────────────────────────────────────────────────────────────'
    : '───────────────────────────────────────────────────────────';
  const dots = '··········';
  const expectedMap = horizontal ? [
    ' '.repeat(40) + top,
    line80('Claude', '●', liveClaude, '  ● ON  3 ms    ' + dots),
    line80('Codex', '●', '━━━━━━━━━━━━ 3m ago ⚠ ━━━━┥', '  127.0.0.1:51790'),
    line80('Gemini', '○', noLine, '  up 2h 14m · v0.9.2'),
    line80('Grok', '●', liveGrok, '  ⟳ 1 call in progress'),
    ' '.repeat(40) + bottom,
  ] : [
    '  ' + top, '  │' + box('  ● ON  3 ms    ' + dots), '  │' + box('  127.0.0.1:51790'),
    '  │' + box('  up 2h 14m · v0.9.2'), '  ╰───┰───────────────────────╯',
    '      ┝━━━━ ● Claude   12s ago', '      ┝━━━━ ● Codex    3m ago ⚠',
    '      │     ○ Gemini   Not Available', '      └┄┄┄┄ ● Grok     not used yet',
  ];
  const actual = screens[0].split('\n').map(line => line.trimEnd());
  t.diagnostic(actual.join('\n'));
  assert.ok(actual.length <= rows);
  assert.deepEqual(actual, [
    title, titleRule,
    '  ARC v0.9.2  ↑ 0.9.3',
    ...(horizontal ? ['  Run mode    Supervised', '  Language    Korean', '  Subagents   4', '']
      : ['  Supervised · Korean · 4 subagents']),
    ...expectedMap, ' '.repeat(horizontal ? 4 : 2) + '⚠ Codex · arc_record · runtime error · 11m ago', '',
    '> MCP server          ◀ On ▶', ...(rows === 20 ? ['1-1/5'] : ['  Recent errors       1 · newest 11m ago',
    '', '  Upgrade             0.9.2 → 0.9.3',
    '  Apply', '  Back']), '', bottomRule,
    '↑/↓ Select · ←/→ Change · Enter Continue · Esc Home',
  ]);
});

for (const failed of [false, true]) test('[feedback] rendered ' + (failed ? 'failed' : 'successful') + ' Apply', async () => {
  const viewport = {columns: 80, rows: 24};
  const screens = [];
  let reads = 0, operations = 0;
  const f = runner({
    version: latest,
    readState: async () => {
      if (++reads === 1) {
        if (failed) throw new Error('status refresh failed');
        return off;
      }
      return outage;
    },
    api: {disable: async () => {
      assert.equal(f.active(), false);
      assert.match(screens.at(-1), /Working/);
      operations++;
      return failed ? {status: 'error', rows: ['Could not stop MCP: permission denied.']} : {status: 'ok'};
    }},
  });
  const events = [
    () => {
      assert.equal(reads, 0);
      assert.match(screens.at(-1), /live · 1s[\s\S]*● ON[\s\S]*··········[\s\S]*> MCP server +◀ On ▶/);
      return {name: 'right'};
    },
    () => {
      assert.equal(operations, 0);
      assert.match(screens.at(-1), /● ON[\s\S]*> MCP server +◀ Off ▶/);
      return back;
    },
    back, enter,
    () => {
      assert.equal(operations, 0);
      assert.match(screens.at(-1), /Turn off MCP[\s\S]*ARC workflows stop[\s\S]*> Back/);
      return back;
    },
    enter,
    ...(failed ? [() => {
      assert.match(screens.at(-1), /Could not stop MCP: permission denied\./);
      return enter;
    }] : []),
    async () => {
      assert.match(screens.at(-1), failed ? /● ON[\s\S]*MCP server +◀ Off ▶/ : /○ OFF[\s\S]*MCP server +◀ Off ▶/);
      await f.tick();
      return {name: 'resize'};
    },
    () => {
      assert.match(screens.at(-1), /● NO RESPONSE[\s\S]*timeout[\s\S]*⚠ workflows stop/);
      return {name: 'down'};
    },
    enter,
  ];
  f.options.ui = createTuiInterface({
    viewport: () => viewport,
    render(screen) {
      const result = renderScreen(screen, viewport);
      screens.push(result.text);
      return result;
    },
    async nextEvent() {
      const event = events.shift();
      assert.ok(event, 'expected to leave Status via Back');
      return typeof event === 'function' ? event() : event;
    },
    setBusy() {},
    discardInput() {},
  });
  await runStatusScreen(f.options);
  assert.equal(operations, 1);
  assert.equal(reads, 2);
  assert.equal(events.length, 0);
});

const mixedSummary = {...summary, mixed: 'Mixed (Claude + Codex)'};
const mixedLines = ['Run mode    Supervised', 'Language    Korean', 'Subagents   4',
  'Routing     Mixed (Claude + Codex)'];
const mixedFolded = 'Supervised · Korean · 4 subagents · Mixed';
const layoutAt = (columns, rows, choiceCount, overrides = {}) =>
  statusLayout({...input, summary: mixedSummary, ...overrides}, {columns, rows, choiceCount})
    .map(row => row.text);

test('[settings] rows and folded line', () => {
  const opts = {summary: mixedSummary, installedCount: 3, columns: 80};
  const result = settingRows(opts);
  assert.deepEqual(result.lines.map(row => row.text), mixedLines);
  assert.equal(result.folded.text, mixedFolded);
  const standalone = settingRows({...opts, summary});
  assert.deepEqual(standalone.lines.map(row => row.text), mixedLines.slice(0, 3));
  assert.equal(standalone.folded.text, 'Supervised · Korean · 4 subagents');
  const unknown = settingRows({...opts, summary: {...summary, unverified: true}});
  assert.equal(unknown.lines.at(-1).text, 'Routing     unverified');
  assert.match(unknown.folded.text, / · unverified$/);
  for (const row of [unknown.lines.at(-1), unknown.folded]) {
    assert.equal(style(row, row.text.indexOf('unverified')).role, 'warn');
  }
  const noSettings = settingRows({...opts, summary: {...summary, settings: null, unverified: true}});
  assert.deepEqual(noSettings.lines.map(row => row.text), ['Routing     unverified']);
  assert.equal(noSettings.folded.text, 'unverified');
  const missing = settingRows({...opts, installedCount: 0});
  assert.deepEqual(missing.lines, []);
  assert.equal(missing.folded.text, '');
});

test('[layout] order of dropped rows at 80 columns', () => {
  const layout = rows => layoutAt(80, rows, 5);
  assert.deepEqual(layout(25).slice(1, 6), [...mixedLines, '']);
  assert.match(layout(25)[6], /╭─ ARC MCP/);
  assert.deepEqual(layout(24).slice(1, 5), mixedLines);
  assert.match(layout(24)[5], /╭─ ARC MCP/);
  assert.equal(layout(23)[1], mixedFolded);
  assert.match(layout(23)[2], /╭─ ARC MCP/);
  assert.ok(layout(17).some(line => line.includes('╭─ ARC MCP')));
  assert.ok(!layout(16).some(line => line.includes('╭─ ARC MCP')));
});

test('[layout] order of dropped rows at 60 columns', () => {
  assert.deepEqual(layoutAt(60, 27, 4).slice(1, 5), mixedLines);
  assert.equal(layoutAt(60, 26, 4)[1], mixedFolded);
  assert.equal(layoutAt(60, 24, 4)[1], mixedFolded);
  assert.ok(layoutAt(60, 24, 4).some(line => line.includes('call in progress')));
  assert.deepEqual(layoutAt(60, 28, 5).slice(1, 5), mixedLines);
  assert.equal(layoutAt(60, 27, 5)[1], mixedFolded);
  assert.equal(layoutAt(60, 24, 5)[1], mixedFolded);
  assert.ok(!layoutAt(60, 24, 5).some(line => line.includes('call in progress')));
  assert.ok(layoutAt(60, 20, 5).some(line => line.includes('╭─ ARC MCP')));
  assert.ok(!layoutAt(60, 19, 5).some(line => line.includes('╭─ ARC MCP')));
});

test('[layout] Notes reserve up to two rows before settings fold', () => {
  const layout = (rows, notes) => layoutAt(80, rows, 5, {summary: {...mixedSummary, notes}});
  assert.equal(layout(24, ['• A'])[1], mixedFolded);
  assert.equal(layout(24, ['• A']).at(-1), '• A');
  for (const [rows, notes, visible] of [
    [25, ['• A'], ['• A']], [26, ['• A', '• B', '• C'], ['• A', '… +2 more']],
  ]) {
    const lines = layout(rows, notes);
    assert.deepEqual(lines.slice(1, 5), mixedLines);
    assert.match(lines[5], /╭─ ARC MCP/);
    assert.deepEqual(lines.slice(-visible.length), visible);
  }
});

test('[layout] minimal screen shows run Configure below the version', () => {
  const missing = {...summary, platforms: platforms.map(platform => ({
    ...platform, status: {...platform.status, state: 'absent'},
  }))};
  const lines = statusLayout({...input, summary: missing, state: unset},
    {columns: 80, rows: 14, choiceCount: 1});
  assert.equal(lines[0].text, 'ARC v0.9.2  ↑ 0.9.3');
  assert.equal(lines[1].text, '◌ run Configure');
  assert.equal(style(lines[1], 0).role, 'warn');
  assert.match(lines[2].text, /MCP/);
});

test('[layout] minimal screen keeps folded settings when a row is free', () => {
  assert.equal(layoutAt(80, 16, 5)[1], mixedFolded);
  assert.match(layoutAt(80, 16, 5)[2], /MCP/);
  assert.match(layoutAt(80, 14, 5)[1], /MCP/);
});

test('[labels] short labels are never cut', () => {
  const fixture = {...summary, platforms: [
    {...platforms[3], state: 'Available (auth unverified)'},
    {...platforms[1], state: 'Unsupported version'},
  ]};
  for (const columns of [80, 60]) {
    const label = (state, platform) => mapRows({...input, state, columns, summary: fixture})
      .find(row => row.text.includes(platform)).text;
    assert.match(label(unset, 'Grok'), /auth unverified/);
    assert.doesNotMatch(label(unset, 'Grok'), /…/);
    assert.match(label(on, 'Codex'), /Unsupported CLI ⚠/);
    assert.doesNotMatch(label(on, 'Codex'), /…/);
  }
});
