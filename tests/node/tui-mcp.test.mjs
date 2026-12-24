import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {readFileSync, realpathSync, utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cellWidth, renderScreen} from '../../lib/tui/render.mjs';
import {mapRows, runStatusScreen} from '../../lib/tui/status.mjs';
import {installerRegistryOf} from '../../lib/platforms/index.mjs';
import {showRecentErrors} from '../../lib/tui/mcp.mjs';
import {statusSummary, statusVersion} from '../../lib/tui/mode.mjs';
import {createTuiInterface} from '../../lib/tui/interface.mjs';
import {readMcpState} from '../../lib/mcp/status-client.mjs';

const load = () => import('../../lib/tui/mcp.mjs');
const now = Date.parse('2026-12-14T14:14:00Z');
const packageVersion = '0.8.0';
const screenOptions = {
  installState: {mode: 'standalone', platforms: []},
  version: statusVersion({packageVersion}),
  packageVersion,
};
const registrations = {
  claude: {state: 'registered'}, codex: {state: 'registered'},
  gemini: {state: 'not_installed'}, grok: {state: 'unsupported'},
};
const context = {userHome: '/fixture', cwd: '/fixture', env: {}};
const installed = ['claude', 'codex', 'gemini', 'grok'].map(platform => ({
  platform, state: platform === 'gemini' ? 'absent' : 'installed',
  target: {home: '/fixture/.' + platform},
}));
const config = {
  schema: 1, enabled: true, packageVersion: '0.8.0', port: 51790,
  endpoint: '/mcp', statusEndpoint: '/arc/status', nodePath: process.execPath,
  homes: {claude: '/fixture/.claude', codex: '/fixture/.codex'}, env: {}, registrations,
};
const on = {setup: 'ok', config, enabled: true, health: 'ok', latencyMs: 3, status: {
  schema: 1, enabled: true, registrations,
  server: {packageVersion: '0.8.0', pid: 4242, startedAt: '2026-12-14T12:00:00Z', uptimeMs: 8040000, port: 51790, endpoint: '/mcp'},
  activity: {
    inFlight: 1, windowMs: 300000, callsInWindow: 23, errorsInWindow: 1,
    callsByTool: {arc_record: 31, arc_cancel: 2, arc_prepare_dispatch: 18, arc_status: 64},
    byPlatform: {
      claude: {calls: 128, lastCallAt: '2026-12-14T14:13:48Z'},
      codex: {calls: 41, lastCallAt: '2026-12-14T14:11:00Z'},
    },
    recentErrors: [
      {at: '2026-12-14T14:02:11Z', tool: 'arc_run_dispatch', platform: 'codex', kind: 'client_disconnected'},
      {at: '2026-12-14T14:01:00Z', tool: 'arc_status', platform: 'claude', kind: 'runtime_error'},
      {at: '2026-12-14T14:00:00Z', tool: 'arc_record', platform: 'claude', kind: 'server_error'},
    ],
  },
}};
const off = {setup: 'ok', config: {...config, enabled: false}, enabled: false};
const targets = [
  {platform: 'claude', path: '~/.claude.json'}, {platform: 'codex', path: '~/.codex/config.toml'},
];
const offDisclosure = 'ARC workflows stop while MCP is off.';
const onDisclosure = 'MCP calls run outside the host CLI sandbox with your user permissions.';
test('[C] shows the affected files and danger action', async () => {
  const {mcpConfirmRows} = await load();
  assert.deepEqual(mcpConfirmRows('off', {targets}), {
    title: 'Turn off MCP',
    rows: [
      'Stop the local MCP server and remove its registration from:',
      '  Claude   ~/.claude.json', '  Codex    ~/.codex/config.toml',
      'ARC workflows stop while MCP is off.',
    ],
    compactRows: [offDisclosure],
    action: {label: 'Turn off', tone: 'danger'},
  });
});

test('[C-on] shows the affected files and permission disclosure', async () => {
  const {mcpConfirmRows} = await load();
  const confirmation = mcpConfirmRows('on', {targets});
  assert.equal(confirmation.title, 'Turn on MCP');
  assert.deepEqual(confirmation.rows, [
    'Start the local MCP server and register it in:',
    '  Claude   ~/.claude.json', '  Codex    ~/.codex/config.toml',
    'MCP calls run outside the host CLI sandbox with your user permissions.',
  ]);
  assert.deepEqual(confirmation.compactRows, [onDisclosure]);
  assert.deepEqual(confirmation.action, {label: 'Turn on', tone: 'confirm'});
});

test('[D] covers the four home status strings and tones', async () => {
  const {mcpHomeLine} = await load();
  const missing = {setup: 'missing'};
  const down = {setup: 'ok', config, enabled: true, health: 'not_responding', reason: 'timeout'};
  for (const [state, text, tone] of [
    [on, 'MCP ● On · last call 12s ago', 'ok'],
    [{...on, status: {...on.status, activity: {byPlatform: {}}}}, 'MCP ● On · not used yet', 'ok'], [down, 'MCP ● Not responding', 'error'],
    [off, 'MCP ⚠ Off', 'warn'], [missing, 'MCP ◌ Not set up', 'warn'],
  ]) assert.deepEqual(mcpHomeLine(state, {now}), {text, tone});
});

for (const [state, label, tone] of [
  ['registered', '12s ago', 'ok'], ['not_registered', 'not linked', 'warn'], ['not_installed', 'not linked', 'warn'],
  ['unsupported', 'not supported', 'muted'], ['user_entry', 'user entry', 'warn'], ['failed', 'link failed', 'error'],
]) test('platform state ' + state + ' shows its label and tone', async () => {
  const f = fixture({...on, status: {...on.status, registrations: {...registrations, claude: {state}}}}, [up, enter]);
  await runStatusScreen(f.options);
  const rendered = f.screens[0];
  const line = rendered.lines.findIndex(row => row.includes('Claude'));
  assert.match(rendered.lines[line], /^ +Claude +● /);
  assert.ok(rendered.lines[line].includes(label));
  const runs = rendered.styles.find(style => style.line === line)?.runs;
  assert.ok(runs.some(run => run.role === 'accentClaude'));
  assert.ok(runs.some(run => run.role === tone && run.from >= rendered.lines[line].indexOf('●') + 2 &&
    run.to <= rendered.lines[line].search(/[┥┤│]/)));
});

const unavailable = reason => ({setup: 'ok', config, enabled: true, health: 'not_responding', reason});
test('MCP state symbols occupy one cell each', () => {
  for (const symbol of '●○◌⚠') assert.equal(cellWidth(symbol), 1, symbol);
});

test('corrupt config shows not set up without connecting', async t => {
  const userHome = await mkdtemp(join(tmpdir(), 'arc-tui-mcp-'));
  t.after(() => rm(userHome, {recursive: true, force: true}));
  const dir = join(userHome, '.arc', 'mcp');
  await mkdir(dir, {recursive: true, mode: 0o700});
  await writeFile(join(dir, 'config.json'), '{not json', {mode: 0o600});
  await writeFile(join(dir, 'token'), 'a'.repeat(43), {mode: 0o600});
  const state = await readMcpState({userHome, fetchImpl: () => assert.fail('must not connect')});
  const summary = statusSummary(screenOptions.installState, installed);
  const rows = mapRows({state, summary, columns: 80, now, packageVersion}).map(({text}) => text);
  assert.ok(rows.some(row => row.includes('◌ NOT SET UP')));
  assert.ok(rows.some(row => row.includes('run Configure')));
});

function fixture(state, events = [], overrides = {}) {
  const api = {enable: async () => assert.fail('unexpected enable'),
    disable: async () => assert.fail('unexpected disable')};
  const screens = [];
  let viewport = {columns: 120, rows: 40};
  const session = {
    viewport: () => viewport, render(screen) {
      const final = renderScreen(screen, this.viewport());
      screens.push({screen, ...final, lines: final.text.split('\n')});
      return final;
    },
    nextEvent: async () => {
      while (typeof events[0] === 'function') await events.shift()();
      return events.shift() ?? {name: 'eof'};
    },
    setBusy() {},
    discardInput() {},
  };
  const ui = createTuiInterface(session);
  return {screens, setViewport: value => {viewport = value;}, options: {...screenOptions, statuses: installed, ui, context, api, initialState: state, readState: async () => state, now: () => now,
    setInterval: () => 1, clearInterval() {}, ...overrides}};
}
const enter = {name: 'enter'}, up = {name: 'up'}, down = {name: 'down'}, right = {name: 'right'}, left = {name: 'left'};
const click = row => ({name: 'click', row, col: 2});

const fallbackMenu = {
  info: ['First detail', 'Second detail', 'Third detail', 'Last detail'],
  infoFallback: {info: ['Last detail']},
  titleDetails: () => ({rule: true}), backRow: true, selected: 1,
};

test('infoFallback is used only when the full information and every row do not fit', async () => {
  for (const rows of [13, 12]) {
    const f = fixture(on, [enter]);
    f.setViewport({columns: 80, rows});
    await f.options.ui.menu('Confirmation', ['Apply'], fallbackMenu);
    const [{screen, lines}] = f.screens;
    const info = rows === 13 ? fallbackMenu.info : ['Last detail'];
    assert.deepEqual(screen.rows, [...info, '', 'Apply', 'Back']);
    assert.ok(lines.includes('  Apply'));
    assert.ok(lines.some(line => line.trimEnd() === '> Back'));
  }
});

test('infoFallback is re-evaluated when the viewport changes', async () => {
  const f = fixture(on, [
    () => f.setViewport({columns: 80, rows: 12}), up,
    () => f.setViewport({columns: 80, rows: 24}), down, enter,
  ]);
  f.setViewport({columns: 80, rows: 24});
  await f.options.ui.menu('Confirmation', ['Apply'], fallbackMenu);
  assert.deepEqual(f.screens.map(({screen}) => screen.rows.slice(0, screen.rows.indexOf(''))), [
    fallbackMenu.info, ['Last detail'], fallbackMenu.info,
  ]);
});

test('infoFallback is ignored with infoAfterRows or renderBody', async () => {
  const {infoFallback, ...fullMenu} = fallbackMenu;
  for (const layout of [{infoAfterRows: true}, {renderBody: () => ({rows: ['Body'], selected: 0})}]) {
    const f = fixture(on, [enter, enter]);
    f.setViewport({columns: 80, rows: 12});
    await f.options.ui.menu('Confirmation', ['Apply'], {...fullMenu, ...layout});
    await f.options.ui.menu('Confirmation', ['Apply'], {...fullMenu, ...layout, infoFallback});
    assert.deepEqual(f.screens[1].screen, f.screens[0].screen);
  }
});

test('infoFallback that still overflows scrolls with capacity 1 and the position marker', async () => {
  const f = fixture(on, [up, down, enter]);
  f.setViewport({columns: 40, rows: 9});
  await f.options.ui.menu('Confirmation', ['Apply'], fallbackMenu);
  assert.deepEqual(f.screens.map(({screen}) => screen.rows), [
    ['Last detail', '', 'Back'], ['Last detail', '', 'Apply'], ['Last detail', '', 'Back'],
  ]);
  for (const [frame, position, selected] of [[0, '2-2/2', '> Back'], [1, '1-1/2', '> Apply'], [2, '2-2/2', '> Back']]) {
    assert.ok(f.screens[frame].lines.includes(position));
    assert.ok(f.screens[frame].lines.some(line => line.trimEnd() === selected));
  }
});

test('refresh reads once per tick and the info callback only draws the cache', async () => {
  let tick, cleared = false, reads = 0;
  await runStatusScreen({
    ...screenOptions, statuses: installed, context, initialState: off, api: {},
    readState: async args => {assert.deepEqual(args, {userHome: '/fixture', timeoutMs: 800});reads++;return on;},
    setInterval(callback, delay) {assert.equal(delay, 1000);tick = callback;return 42;},
    clearInterval(handle) {assert.equal(handle, 42);cleared = true;},
    ui: {async menu(title, rows, {info}) {
      assert.equal(title, 'Status');
      assert.ok(info({columns: 120, rows: 40}).some(row => row.includes('⚠ workflows stop')));
      for (let count = 1; count <= 3; count++) {
        await tick();
        for (let redraw = 0; redraw < 4; redraw++) assert.ok(info({columns: 120, rows: 40}).some(row => row.includes('● ON')));
        assert.equal(reads, count);
      }
      return null;
    }},
  });
  assert.equal(cleared, true);
});

test('no ARC installation shows only the Configure instruction and no toggle', async () => {
  const f = fixture(off, [right, enter]);
  f.options.statuses = [];
  await runStatusScreen(f.options);
  for (const {screen} of f.screens) {
    assert.doesNotMatch(screen.rows[0], /run Configure/);
    assert.ok(screen.rows.some(row => row.includes('run Configure')));
    assert.ok(screen.rows.some(row => row.includes('◌ NOT SET UP')));
    assert.ok(!screen.rows.some(row => row.startsWith('MCP server')));
    assert.ok(!screen.hint.includes('Change'));
  }
});

for (const rawBackIndex of [false, true]) test('Back after a Server change exits without confirming (raw index: ' + rawBackIndex + ')', async () => {
  const f = fixture(on, [right, down, down, down, enter]);
  const calls = [];
  f.options.api.enable = async () => {calls.push('enable');return {status: 'ok'};};
  f.options.api.disable = async () => {calls.push('disable');return {status: 'ok'};};
  if (rawBackIndex) {
    const menu = f.options.ui.menu;
    let reportedBack = false;
    f.options.ui.menu = async (title, rows, options) => {
      const choice = await menu(title, rows, options);
      if (title === 'Status' && choice === null && !reportedBack) {
        reportedBack = true;
        return rows.length;
      }
      return choice;
    };
  }
  await runStatusScreen(f.options);
  assert.deepEqual(calls, []);
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> MCP server +◀ Off ▶/.test(line))));
  assert.ok(f.screens.some(({screen}) => screen.rows[screen.selected] === 'Back'));
  assert.ok(f.screens.every(({screen}) => screen.title === 'Status'), 'Back must not open a confirmation');
});

for (const confirm of [false, true]) test('Off calls disable only after confirmation (' + confirm + ')', async () => {
  const f = fixture(on, [right, down, down, enter, ...(confirm ? [up] : []), enter, down, enter]);
  let disables = 0;
  f.options.api.disable = async ctx => {
    assert.equal(ctx, context);assert.equal(f.screens.at(-2).screen.title, 'Turn off MCP');
    disables++;return {status: 'ok'};
  };
  f.options.readState = async () => off;
  await runStatusScreen(f.options);
  assert.equal(disables, Number(confirm));
  const confirmation = f.screens.find(({screen}) => screen.title === 'Turn off MCP');
  assert.ok(confirmation.lines.some(line => line.includes('~/.claude.json')));
  assert.ok(confirmation.lines.some(line => line.includes('~/.codex/config.toml')));
  assert.ok(!confirmation.lines.some(line => /Gemini|Grok/.test(line)));
});

test('On confirms eligible config paths and styles the sandbox disclosure as a warning', async () => {
  const f = fixture(off, [right, down, down, enter, up, enter, down, enter]);
  let enables = 0;
  f.options.api.enable = async ctx => {assert.equal(ctx, context);enables++;return {status: 'ok'};};
  f.options.readState = async () => on;
  await runStatusScreen(f.options);
  assert.equal(enables, 1);
  const confirmation = f.screens.find(({screen}) => screen.title === 'Turn on MCP');
  const line = confirmation.lines.findIndex(row => row.includes('outside the host CLI sandbox'));
  assert.ok(confirmation.styles.find(style => style.line === line).runs.some(run => run.role === 'warn'));
  assert.ok(confirmation.lines.some(row => row.includes('~/.claude.json')));
  assert.ok(!confirmation.lines.some(row => /Gemini|Grok/.test(row)));
});

async function renderConfirmation(state, {columns, rows}, {withoutFallback = false} = {}) {
  const f = fixture(state, [
    right, down, down, () => f.setViewport({columns, rows}), enter, enter, down, enter,
  ]);
  const title = state.enabled ? 'Turn off MCP' : 'Turn on MCP';
  if (withoutFallback) {
    const menu = f.options.ui.menu;
    f.options.ui.menu = (name, actions, options) => {
      if (name !== title) return menu(name, actions, options);
      const {infoFallback, ...fullOptions} = options;
      return menu(name, actions, fullOptions);
    };
  }
  await runStatusScreen(f.options);
  const confirmation = f.screens.find(({screen}) => screen.title === title);
  assert.ok(confirmation, title);
  return confirmation;
}

for (const [label, state, disclosure, intro] of [
  ['Turn off', on, offDisclosure, 'Stop the local MCP server'],
  ['Turn on', off, onDisclosure, 'Start the local MCP server'],
]) {
  const withWarning = state === off ? ' with the warning tone' : '';
  test(`the ${label} confirmation keeps the action and Back visible at 60x12 and 80x12${withWarning}`, async () => {
    for (const columns of [60, 80]) {
      const frame = await renderConfirmation(state, {columns, rows: 12});
      assert.ok(frame.lines.includes('  ' + label), `${columns}x12 action`);
      assert.ok(frame.lines.some(line => line.trimEnd() === '> Back'), `${columns}x12 Back`);
      assert.ok(!frame.lines.some(line => line.includes(intro) || line.includes('~/.claude.json')));
      const info = frame.lines.slice(2, 2 + (state === off && columns === 60 ? 2 : 1));
      assert.equal(info.map(line => line.trim()).join(' '), disclosure);
      assert.equal(frame.lines[2 + info.length].trim(), '');
      if (state === off) {
        for (const [index] of info.entries()) assert.ok(runsOf(frame, index + 2).some(run => run.role === 'warn'));
      }
    }
  });
}

test('the confirmation at 80x24 draws the same information and styles as before', async () => {
  const viewport = {columns: 80, rows: 24};
  for (const [state, intro, disclosure] of [
    [on, 'Stop the local MCP server', offDisclosure], [off, 'Start the local MCP server', onDisclosure],
  ]) {
    const frame = await renderConfirmation(state, viewport);
    const full = await renderConfirmation(state, viewport, {withoutFallback: true});
    assert.deepEqual(frame.screen, full.screen);
    assert.deepEqual(frame.styles, full.styles);
    for (const content of [intro, '~/.claude.json', '~/.codex/config.toml', disclosure]) {
      assert.ok(lineOf(frame, content) >= 0, content);
    }
    if (state === off) assert.ok(runsOf(frame, lineOf(frame, disclosure)).some(run => run.role === 'warn'));
  }
});

const mainScreens = f => f.screens.filter(({screen}) => screen.title === 'Status');

for (const [name, event] of [['click', click(12)], ['Enter', enter], ['Left', left], ['Right', right]]) test('Server ' + name + ' only changes the displayed value', async () => {
  const f = fixture(on, [event, up, enter]);
  await runStatusScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'Status'), 'no confirmation opens');
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> MCP server +◀ Off ▶/.test(line))));
});

test('Apply without a change shows a notice and stays on the screen', async () => {
  const f = fixture(on, [down, down, enter, down, enter]);
  await runStatusScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'Status'));
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('No changes to apply.'))));
});

test('changing Server clears the no-change notice', async () => {
  const f = fixture(on, [down, down, enter, up, up, right, down, down, down, enter]);
  await runStatusScreen(f.options);
  const shown = f.screens.findIndex(({lines}) => lines.some(line => line.includes('No changes to apply.')));
  const changed = f.screens.findIndex(({lines}) => lines.some(line => /MCP server +◀ Off ▶/.test(line)));
  assert.ok(shown >= 0 && changed > shown);
  assert.ok(!f.screens[changed].lines.some(line => line.includes('No changes to apply.')));
});

test('a confirmed Apply runs one operation and clears the changed value', async () => {
  const f = fixture(on, [right, down, down, enter, up, enter, down, enter]);
  let disables = 0;
  f.options.api.disable = async () => {disables++;return {status: 'ok'};};
  await runStatusScreen(f.options);
  assert.equal(disables, 1);
  assert.ok(mainScreens(f).at(-1).lines.some(line => /MCP server +◀ On ▶/.test(line)));
});

test('cancelling the confirmation keeps the changed value and the Apply selection', async () => {
  const f = fixture(on, [right, down, down, enter, enter, down, enter]);
  await runStatusScreen(f.options);
  const confirmation = f.screens.findIndex(({screen}) => screen.title === 'Turn off MCP');
  const next = f.screens.slice(confirmation).find(({screen}) => screen.title === 'Status');
  assert.ok(next.lines.some(line => /MCP server +◀ Off ▶/.test(line)));
  assert.equal(next.screen.rows[next.screen.selected], 'Apply');
});

test('a failed operation keeps the changed value after the result page closes', async () => {
  const f = fixture(on, [right, down, down, enter, up, enter, enter, down, enter]);
  f.options.api.disable = async () => ({status: 'failed', rows: ['Could not stop.']});
  await runStatusScreen(f.options);
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('Could not stop.'))));
  assert.ok(mainScreens(f).at(-1).lines.some(line => /MCP server +◀ Off ▶/.test(line)));
});

// Runs the Status screen with queued operation results; `after` is the state read back once an operation ends.
async function operationRun(state, events, {results = [], after = state} = {}) {
  const f = fixture(state, events);
  const calls = [];
  for (const name of ['enable', 'disable']) f.options.api[name] = async () => {
    calls.push(name);
    return {status: results.shift() ?? 'ok', rows: ['Operation failed.']};
  };
  f.options.readState = async () => after;
  await runStatusScreen(f.options);
  assert.equal(events.length, 0, 'every event is consumed');
  return {f, calls};
}
const applyToggled = [right, down, down, enter, up, enter];
const confirmAgain = [enter, up, enter];
const closePage = enter, leave = [down, enter];
const toggleTwiceAndApply = [up, up, right, right, down, down, enter];
const noChanges = f => mainScreens(f).at(-1).lines.some(line => line.includes('No changes to apply.'));

for (const [name, operation, state, after] of [['Off', 'disable', on, off], ['On', 'enable', off, on]]) {
  test('a failed ' + name + ' runs again on every Apply until it succeeds', async () => {
    const {f, calls} = await operationRun(state,
      [...applyToggled, closePage, ...confirmAgain, closePage, ...confirmAgain, enter, ...leave],
      {results: ['failed', 'failed', 'ok'], after});
    assert.deepEqual(calls, [operation, operation, operation]);
    assert.equal(screensOf(f, 'Turn ' + name.toLowerCase() + ' MCP').filter(({screen}) => screen.rows[screen.selected] === 'Back').length, 3,
      'each run goes through the confirmation');
    assert.ok(noChanges(f));
  });
}

test('a successful retry of On forgets the failure', async () => {
  const {f, calls} = await operationRun(off,
    [...applyToggled, closePage, ...confirmAgain, ...toggleTwiceAndApply, ...leave],
    {results: ['failed', 'ok'], after: on});
  assert.deepEqual(calls, ['enable', 'enable']);
  assert.ok(noChanges(f));
});

test('a reopened screen can run Off again after On and back to Off', async () => {
  const {calls} = await operationRun(off, [right, right, down, down, enter, up, enter, ...leave]);
  assert.deepEqual(calls, ['disable']);
});

test('On and back to Off without a setup has nothing to apply', async () => {
  const {f, calls} = await operationRun({setup: 'missing'}, [right, right, down, down, enter, ...leave]);
  assert.deepEqual(calls, []);
  assert.ok(noChanges(f));
});

test('Off and back to On while running has nothing to apply', async () => {
  const {f, calls} = await operationRun(on, [right, right, down, down, enter, ...leave]);
  assert.deepEqual(calls, []);
  assert.ok(noChanges(f));
});

for (const [name, state, operation] of [['Off', on, 'disable'], ['On', {setup: 'missing'}, 'enable']]) {
  test('changing back after a failed ' + name + ' runs nothing', async () => {
    const {f, calls} = await operationRun(state,
      [...applyToggled, closePage, up, up, right, down, down, enter, ...leave], {results: ['failed']});
    assert.deepEqual(calls, [operation]);
    assert.ok(noChanges(f));
  });
}

test('Back discards the change and reopening shows the current server value', async () => {
  const events = [right, up, enter], f = fixture(on, events);
  await runStatusScreen(f.options);
  events.push(up, enter);
  const before = f.screens.length;
  await runStatusScreen(f.options);
  assert.ok(f.screens[before].lines.some(line => /MCP server +◀ On ▶/.test(line)));
});

async function realLockRun(t, lockContent, columns) {
  const {createMcpStep} = await import('../../lib/management/mcp.mjs');
  const userHome = realpathSync(await mkdtemp(join(tmpdir(), 'arc-tui-lock-')));
  t.after(() => rm(userHome, {recursive: true, force: true}));
  const lockFile = join(userHome, '.arc/management.lock');
  await mkdir(join(userHome, '.arc'), {recursive: true});
  await writeFile(lockFile, lockContent === undefined ? '' : lockContent(userHome));
  if (lockContent === undefined) {
    const future = new Date(Date.now() + 60000);
    utimesSync(lockFile, future, future);
  }
  const before = readFileSync(lockFile);
  const step = createMcpStep({run: async () => assert.fail('must not run'), packageRoot: process.cwd()});
  const f = fixture(on, [right, down, down, enter, up, enter, enter, down, enter]);
  f.setViewport({columns, rows: 40});
  f.options.context = {userHome, cwd: userHome, env: {}};
  f.options.api.enable = ctx => step.enable(ctx);
  f.options.api.disable = ctx => step.disable(ctx);
  await runStatusScreen(f.options);
  assert.ok(mainScreens(f).at(-1).lines.some(line => /MCP server +◀ Off ▶/.test(line)));
  assert.deepEqual(readFileSync(lockFile), before);
  return {f, lockFile};
}

test('a held management lock shows holder and pid on the result screen and keeps state', async t => {
  const content = () => JSON.stringify({schema: 1, pid: process.pid, holder: 'tui', operation: 'upgrade', startedAt: '2026-12-16T00:00:00.000Z'});
  const {f} = await realLockRun(t, content, 240);
  const expected = 'MCP: failed (management_busy) — holder tui, pid ' + process.pid;
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.trim() === expected)));
});

for (const columns of [240, 80]) test('a corrupt management lock shows its path on the result screen at ' + columns + ' columns', async t => {
  const {f, lockFile} = await realLockRun(t, undefined, columns);
  const fixed = 'MCP: failed (management_busy) — lock file ' + lockFile;
  if (columns === 240) assert.ok(f.screens.some(({lines}) => lines.some(line => line.trim() === fixed)));
  else assert.ok(f.screens.some(({lines}) => lines.map(line => line.replace(/\s/g, '')).join('').includes(lockFile)));
});

const withErrors = (list, extra = {}) => ({...on, status: {...on.status, activity: {...on.status.activity, recentErrors: list, ...extra}}});
const lineOf = (rendered, text) => rendered.lines.findIndex(line => line.includes(text));
const runsOf = (rendered, index) => rendered.styles.find(style => style.line === index)?.runs ?? [];
const twenty = Array.from({length: 20}, (_, index) => ({
  at: new Date(Date.parse('2026-12-14T14:10:00Z') - index * 1000).toISOString(),
  tool: 'arc_t' + String(index).padStart(2, '0'), platform: index % 2 ? 'claude' : 'codex', kind: 'runtime_error',
}));
const screensOf = (f, title) => f.screens.filter(({screen}) => screen.title === title);
const wheelDown = {name: 'wheel', direction: 'down'};
const backFromErrors = [enter, down, down, enter];

test('Apply is the confirm color, Server and Recent errors have none, Back is cancel', async () => {
  const f = fixture(on, [down, up, up, enter]);
  await runStatusScreen(f.options);
  const [first, second] = f.screens;
  const apply = runsOf(first, lineOf(first, 'Apply')).find(run => run.role === 'actionConfirm');
  assert.deepEqual([apply.fg, apply.bold], [[52, 211, 153], true]);
  assert.ok(!runsOf(first, lineOf(first, 'Recent errors')).some(run => /^action/.test(run.role)));
  assert.equal(runsOf(first, lineOf(first, 'Back')).find(run => run.role === 'actionCancel')?.role, 'actionCancel');
  assert.ok(!runsOf(second, lineOf(second, 'MCP server')).some(run => /^action/.test(run.role)), 'unselected Server');
  assert.deepEqual(first.screen.rowKinds.filter(Boolean), ['confirm', 'cancel']);
});

test('the confirmation screen keeps its color', async () => {
  const f = fixture(on, [right, down, down, enter, up, enter, down, enter]);
  f.options.api.disable = async () => ({status: 'ok'});
  await runStatusScreen(f.options);
  assert.deepEqual(screensOf(f, 'Turn off MCP')[0].screen.rowKinds.filter(Boolean), ['danger', 'cancel']);
});

const errorsRowOf = async state => {
  const f = fixture(state, [up, enter]);
  await runStatusScreen(f.options);
  return f.screens[0].lines.find(line => line.includes('Recent errors')).trimEnd();
};
test('the Recent errors row shows the count and newest time, none, or a dash', async () => {
  assert.equal(await errorsRowOf(on), '  Recent errors       3 · newest 11m ago');
  assert.equal(await errorsRowOf(withErrors([])), '  Recent errors       none');
  assert.equal(await errorsRowOf(off), '  Recent errors       —');
  assert.equal(await errorsRowOf(unavailable('timeout')), '  Recent errors       —');
});

test('the Recent errors row follows the one-second refresh', async () => {
  let tick;
  const shown = [];
  await runStatusScreen({
    ...screenOptions, statuses: installed, context, initialState: on, api: {}, now: () => now,
    readState: async () => withErrors(twenty.slice(0, 5)),
    setInterval(callback) {tick = callback;return 1;}, clearInterval() {},
    ui: {async menu(title, rows, {formatRow}) {
      assert.deepEqual(rows, ['MCP server', 'Recent errors', 'Apply']);
      shown.push(formatRow('Recent errors', {selected: 0, frame: 0}));
      await tick();
      shown.push(formatRow('Recent errors', {selected: 0, frame: 0}));
      return null;
    }},
  });
  assert.deepEqual(shown, ['Recent errors       3 · newest 11m ago', 'Recent errors       5 · newest 4m ago']);
});

test('Recent errors opens its screen and Back keeps the selection, changed value and notice', async () => {
  const f = fixture(on, [right, down, enter, ...backFromErrors]);
  await runStatusScreen(f.options);
  const titles = f.screens.map(({screen}) => screen.title);
  assert.ok(titles.includes('Recent errors'));
  const after = f.screens.slice(titles.indexOf('Recent errors')).find(({screen}) => screen.title === 'Status');
  assert.match(after.screen.rows[after.screen.selected], /^Recent errors +3 · newest/);
  assert.ok(after.lines.some(line => /MCP server +◀ Off ▶/.test(line)));
});

test('a notice survives the Recent errors screen and enable/disable are never called', async () => {
  const f = fixture(on, [down, down, enter, up, enter, enter, down, down, enter]);
  await runStatusScreen(f.options);
  const titles = f.screens.map(({screen}) => screen.title);
  const after = f.screens.slice(titles.indexOf('Recent errors')).find(({screen}) => screen.title === 'Status');
  assert.ok(after.lines.some(line => line.includes('No changes to apply.')));
  assert.match(after.screen.rows[after.screen.selected], /^Recent errors/);
});

test('the error screen is a table with accents, a red Error and relative times', async () => {
  const f = fixture(on, [down, enter, ...backFromErrors]);
  f.setViewport({columns: 80, rows: 30});
  await runStatusScreen(f.options);
  const screen = screensOf(f, 'Recent errors')[0];
  assert.match(screen.lines[0], /^⠋ Recent errors +live · 1s$/);
  const start = lineOf(screen, 'Platform');
  assert.deepEqual(screen.lines.slice(start, start + 4).map(line => line.trimEnd()), [
    '  Platform   Tool               Error           When',
    '  Codex      arc_run_dispatch   timeout         11m ago',
    '  Claude     arc_status         runtime error   13m ago',
    '  Claude     arc_record         server error    14m ago',
  ]);
  assert.equal(runsOf(screen, start).length, 0, 'header is the default color');
  assert.ok(runsOf(screen, start + 1).some(run => run.role === 'accentCodex' && run.from === 2 && run.to === 7));
  assert.ok(runsOf(screen, start + 2).some(run => run.role === 'accentClaude'));
  const error = runsOf(screen, start + 2).find(run => run.role === 'error');
  assert.equal(screen.lines[start + 2].slice(error.from, error.to), 'runtime error');
  assert.equal(screen.screen.rows[screen.screen.selected], 'Back');
});

test('unknown or empty platforms and kinds render safely in the error screen', async () => {
  const list = [
    {at: 'bad', tool: 'arc_a', platform: 'zeta', kind: 'mystery'},
    {at: '2026-12-14T14:00:00Z', tool: 'arc_b', platform: '', kind: 'server_error'},
    {at: '2026-12-14T14:00:00Z', tool: 'arc_c', platform: '\x1b[31mx', kind: 'server_error'},
  ];
  const f = fixture(withErrors(list), [down, enter, ...backFromErrors]);
  await runStatusScreen(f.options);
  const text = screensOf(f, 'Recent errors')[0].lines.join('\n');
  assert.match(text, /zeta +arc_a +mystery +—/);
  assert.match(text, /—  +arc_b +server error +14m ago/);
  assert.ok(!text.includes('\x1b'));
  assert.match(text, /\\x1bx|\\x1b\[31mx/);
});

test('twenty errors show 15 rows at 80x24, scroll by line with Back selected, and clamp', async () => {
  const f = fixture(withErrors(twenty), [down, enter, down, down, down, wheelDown, down, down, wheelDown, up, ...backFromErrors]);
  f.setViewport({columns: 80, rows: 24});
  await runStatusScreen(f.options);
  const views = screensOf(f, 'Recent errors');
  const rowsOfView = view => view.lines.filter(line => /arc_t\d\d/.test(line));
  assert.equal(rowsOfView(views[0]).length, 15);
  assert.ok(views[0].lines.length <= 24);
  assert.match(views[0].lines[0], /Recent errors +1-15\/20 · live · 1s$/);
  assert.match(views[1].lines[0], /2-16\/20/);
  assert.match(rowsOfView(views[1])[0], /arc_t01/);
  assert.match(views[3].lines[0], /4-18\/20/);
  assert.ok(views.some(view => /6-20\/20/.test(view.lines[0])), 'clamped at the last row');
  assert.ok(!views.some(view => /7-21/.test(view.lines[0])));
  assert.ok(views.every(view => view.screen.rows[view.screen.selected] === 'Back'));
  const last = views.find(view => /6-20\/20/.test(view.lines[0]));
  assert.match(rowsOfView(last).at(-1), /arc_t19/);
});

test('a scrolled error screen keeps the viewed rows when new errors arrive', async () => {
  let current = withErrors(twenty);
  const fresh = [0, 1].map(index => ({at: '2026-12-14T14:11:0' + index + 'Z', tool: 'arc_n0' + index, platform: 'codex', kind: 'server_error'}));
  const f = fixture(current, [down, down, down, async () => {
    current = withErrors([...fresh, ...twenty.slice(0, 18)]);
  }, down, enter]);
  f.setViewport({columns: 80, rows: 14});
  await showRecentErrors({
    ui: f.options.ui, getState: () => current, now: () => now, registry: installerRegistryOf(),
    startPoll: () => () => {},
  });
  const views = screensOf(f, 'Recent errors');
  const top = view => view.lines.find(line => /arc_[tn]\d\d/.test(line)).match(/arc_[tn]\d\d/)[0];
  assert.equal(top(views[3]), 'arc_t03');
  assert.equal(top(views.at(-1)), 'arc_t04', 'offset moved with the two new rows');
});

for (const columns of [50, 40]) test('the error screen fits ' + columns + ' columns and drops When together', async () => {
  const f = fixture(on, [down, enter, ...backFromErrors]);
  f.setViewport({columns, rows: 30});
  await runStatusScreen(f.options);
  const screen = screensOf(f, 'Recent errors')[0];
  for (const line of screen.lines) assert.ok([...line].reduce((sum, ch) => sum + cellWidth(ch), 0) <= columns - 1, line);
  assert.ok(!screen.lines.some(line => /When|ago/.test(line)));
  assert.match(screen.lines.join('\n'), /Platform +Tool/);
  assert.match(screen.lines.join('\n'), /Codex +arc_run_dispatch/);
});

for (const [name, state, text] of [
  ['none', withErrors([]), 'No errors since the server started.'],
  ['off', off, 'MCP is off.'],
  ['unresponsive', unavailable('timeout'), 'The MCP server is not responding.'],
]) test('the error screen shows the ' + name + ' state in gray', async () => {
  const f = fixture(state, [down, enter, ...backFromErrors]);
  await runStatusScreen(f.options);
  const screen = screensOf(f, 'Recent errors')[0];
  const index = lineOf(screen, text);
  assert.ok(index >= 0);
  assert.ok(runsOf(screen, index).some(run => run.role === 'muted'));
  assert.ok(!screen.lines.some(line => line.includes('Platform')));
});

test('the menu gap between Recent errors and Apply is skipped by arrows and clicks', async () => {
  const viewport = {columns: 80, rows: 30};
  const baseline = fixture(on, [up, enter]);
  baseline.setViewport(viewport);
  await runStatusScreen(baseline.options);
  const first = baseline.screens[0];
  const errors = lineOf(first, 'Recent errors');
  const f = fixture(on, [down, down, click(errors + 1), click(errors + 2), click(errors + 3)]);
  f.setViewport(viewport);
  await runStatusScreen(f.options);
  const shown = mainScreens(f);
  assert.deepEqual(shown.slice(0, 3).map(({screen}) => screen.rows[screen.selected].trimEnd().replace(/ +◀ On ▶$/, '')),
    ['MCP server', 'Recent errors       3 · newest 11m ago', 'Apply']);
  assert.equal(shown[2].lines[errors + 1].trim(), '', 'the gap line is empty');
  assert.ok(shown.slice(3).some(({lines}) => lines.some(line => line.includes('No changes to apply.'))), 'Apply was clicked, the gap was not');
  assert.ok(shown.every(({screen}) => screen.title === 'Status'), 'the gap click opens nothing');
});
