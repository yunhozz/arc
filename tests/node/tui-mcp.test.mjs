import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {readFileSync, realpathSync, utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cellWidth, renderScreen} from '../../lib/tui/render.mjs';
import {createTuiInterface} from '../../lib/tui/interface.mjs';
import {readMcpState} from '../../lib/mcp/status-client.mjs';

const load = () => import('../../lib/tui/mcp.mjs');
const now = Date.parse('2026-12-14T14:14:00Z');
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
const options = {width: 120, now, spinnerFrame: 2};

test('[A] shows server, per-platform calls, activity bars and no error table or counting disclosure', async () => {
  const {mcpScreenRows} = await load();
  const rows = mcpScreenRows(on, options);
  assert.deepEqual(rows.slice(0, 3), [
    'Address             127.0.0.1:51790', 'Health              ● Responding (3 ms)', 'Version · Uptime    0.8.0 · 2h 14m',
  ]);
  assert.deepEqual(rows.slice(8), [
    'Grok       ◌ Not supported    —   —',
    '',
    '── Activity · last 5 min ─────────────',
    'Calls 23        Errors 1        In flight 1',
    '',
    '── Top tools · since start ───────────',
    'arc_status             64  ▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆',
    'arc_record             31  ▆▆▆▆▆▆▆▆▆▆',
    'arc_prepare_dispatch   18  ▆▆▆▆▆▆',
  ]);
  const text = rows.join('\n');
  assert.ok(!/arc_run_dispatch|runtime error|server error|Recent errors|fell back/.test(text));
});

test('[A] platform table matches the approved spec lines exactly', async () => {
  const {mcpScreenRows} = await load();
  const {text} = renderScreen({title: 'MCP Server', rows: mcpScreenRows(on, options)}, {columns: 120, rows: 40});
  const lines = text.split('\n');
  const start = lines.findIndex(line => line.startsWith('  Platform'));
  assert.deepEqual(lines.slice(start, start + 5), [
    '  Platform   Registered     Calls   Last call',
    '  Claude     ● Yes            128   12s ago',
    '  Codex      ● Yes             41   3m ago',
    '  Gemini     ○ No               —   —',
    '  Grok       ◌ Not supported    —   —',
  ]);
});

test('[B] warns and names only installed, supported registration targets', async () => {
  const {mcpScreenRows} = await load();
  assert.deepEqual(mcpScreenRows(off, {...options, platforms: installed}), [
    '', '⚠ MCP is off. Orchestrator uses direct node calls on every platform.',
    '  Turn on to start the local server and register Claude, Codex.',
  ]);
});

const targets = [
  {platform: 'claude', path: '~/.claude.json'}, {platform: 'codex', path: '~/.codex/config.toml'},
];
test('[C] shows the affected files and danger action', async () => {
  const {mcpConfirmRows} = await load();
  assert.deepEqual(mcpConfirmRows('off', {targets}), {
    title: 'Turn off MCP',
    rows: [
      'Stop the local MCP server and remove its registration from:',
      '  Claude   ~/.claude.json', '  Codex    ~/.codex/config.toml',
      'ARC workflows stop while MCP is off. Turn it on again in Status to resume.',
    ],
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
  assert.deepEqual(confirmation.action, {label: 'Turn on', tone: 'confirm'});
});

test('[D] covers the four home status strings and tones', async () => {
  const {mcpHomeLine} = await load();
  const missing = {setup: 'missing'};
  const down = {setup: 'ok', config, enabled: true, health: 'not_responding', reason: 'timeout'};
  for (const [state, text, tone] of [
    [on, 'MCP ● On · 23 calls in 5 min', 'ok'], [down, 'MCP ● Not responding', 'error'],
    [off, 'MCP ⚠ Off', 'warn'], [missing, 'MCP ◌ Not set up', 'warn'],
  ]) assert.deepEqual(mcpHomeLine(state, {callsInWindow: 23}), {text, tone});
});

for (const [state, label, tone] of [
  ['registered', '● Yes', 'ok'], ['not_registered', '○ No', 'muted'], ['not_installed', '○ No', 'muted'],
  ['unsupported', '◌ Not supported', 'warn'], ['user_entry', '◌ User entry', 'warn'], ['failed', '● Failed', 'error'],
]) test('platform state ' + state + ' shows its label and tone', async () => {
  const rendered = await draw({...on, status: {...on.status, registrations: {...registrations, claude: {state}}}});
  const line = rendered.lines.findIndex(row => row.includes('Claude'));
  assert.match(rendered.lines[line], new RegExp('Claude +' + label));
  const runs = rendered.styles.find(style => style.line === line)?.runs;
  assert.ok(runs.some(run => run.role === 'accentClaude'));
  assert.ok(runs.some(run => run.role === tone));
});

const unavailable = reason => ({setup: 'ok', config, enabled: true, health: 'not_responding', reason});
for (const reason of ['connection_refused', 'timeout', 'unauthorized']) test('not responding shows ' + reason, async () => {
  const {mcpScreenRows} = await load();
  assert.ok(mcpScreenRows(unavailable(reason), options).includes('Health              ● Not responding — ' + reason));
});

test('no response shows dashes instead of platform call data', async () => {
  const {mcpScreenRows} = await load();
  assert.match(mcpScreenRows(unavailable('timeout'), options).join('\n'), /Claude +● Yes +— +—/);
});

test('small terminal rows fit within 40 cells', async () => {
  const {mcpScreenRows} = await load();
  for (const state of [on, off, unavailable('connection_refused')]) {
    assert.ok(mcpScreenRows(state, {...options, width: 40}).every(row =>
      [...row].reduce((width, ch) => width + cellWidth(ch), 0) <= 40));
  }
});

test('MCP state symbols occupy one cell each', () => {
  for (const symbol of '●○◌⚠') assert.equal(cellWidth(symbol), 1, symbol);
});

test('corrupt config shows not set up without connecting', async t => {
  const {mcpScreenRows} = await load();
  const userHome = await mkdtemp(join(tmpdir(), 'arc-tui-mcp-'));
  t.after(() => rm(userHome, {recursive: true, force: true}));
  const dir = join(userHome, '.arc', 'mcp');
  await mkdir(dir, {recursive: true, mode: 0o700});
  await writeFile(join(dir, 'config.json'), '{not json', {mode: 0o600});
  await writeFile(join(dir, 'token'), 'a'.repeat(43), {mode: 0o600});
  const state = await readMcpState({userHome, fetchImpl: () => assert.fail('must not connect')});
  assert.deepEqual(mcpScreenRows(state, options), ['Health              ◌ Not set up — run Configure']);
});

function fixture(state, events = [], overrides = {}) {
  const api = {collectStatus: async () => installed, enable: async () => assert.fail('unexpected enable'),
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
  return {screens, setViewport: value => {viewport = value;}, options: {ui, context, api, initialState: state, readState: async () => state, now: () => now,
    setInterval: () => 1, clearInterval() {}, ...overrides}};
}
const enter = {name: 'enter'}, up = {name: 'up'}, down = {name: 'down'}, right = {name: 'right'}, left = {name: 'left'};
const click = row => ({name: 'click', row, col: 2});

async function draw(state) {
  const {runMcpScreen} = await load();
  const f = fixture(state, [up, enter]);
  await runMcpScreen(f.options);
  return f.screens[0];
}

test('[A] renders the brief-approved title and Server above the status rows', async () => {
  const rendered = await draw(on);
  assert.match(rendered.lines[0], /^⠋ MCP Server +live · 1s$/);
  assert.match(rendered.lines[1], /^─{38}$/);
  assert.match(rendered.lines[2], /^> Server +◀ On ▶/);
  assert.match(rendered.lines[3], /^  Address +127\.0\.0\.1:51790/);
  assert.match(rendered.lines.at(-1), /↑\/↓ Select · ←\/→ Change · Enter Continue · Esc Home/);
});

test('refresh reads once per tick and the info callback only draws the cache', async () => {
  const {runMcpScreen} = await load();
  let tick, cleared = false, reads = 0;
  await runMcpScreen({
    context, initialState: off, api: {collectStatus: async () => installed},
    readState: async args => {assert.deepEqual(args, {userHome: '/fixture', timeoutMs: 800});reads++;return on;},
    setInterval(callback, delay) {assert.equal(delay, 1000);tick = callback;return 42;},
    clearInterval(handle) {assert.equal(handle, 42);cleared = true;},
    ui: {async menu(title, rows, {info}) {
      assert.equal(title, 'MCP Server');
      assert.ok(info({columns: 120}).some(row => row.includes('MCP is off')));
      for (let count = 1; count <= 3; count++) {
        await tick();
        for (let redraw = 0; redraw < 4; redraw++) assert.ok(info({columns: 120}).some(row => row.includes('Responding')));
        assert.equal(reads, count);
      }
      return null;
    }},
  });
  assert.equal(cleared, true);
});

test('no ARC installation shows only the Configure instruction and no toggle', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(off, [right, enter]);
  f.options.api.collectStatus = async () => [];
  await runMcpScreen(f.options);
  for (const {screen} of f.screens) {
    assert.equal(screen.rows[0], 'Install ARC with Configure first.');
    assert.ok(!screen.rows.some(row => row.startsWith('Server')));
    assert.ok(!screen.hint.includes('Change'));
  }
});

for (const rawBackIndex of [false, true]) test('Back after a Server change exits without confirming (raw index: ' + rawBackIndex + ')', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, down, enter]);
  const calls = [];
  f.options.api.enable = async () => {calls.push('enable');return {status: 'ok'};};
  f.options.api.disable = async () => {calls.push('disable');return {status: 'ok'};};
  if (rawBackIndex) {
    const menu = f.options.ui.menu;
    let reportedBack = false;
    f.options.ui.menu = async (title, rows, options) => {
      const choice = await menu(title, rows, options);
      if (title === 'MCP Server' && choice === null && !reportedBack) {
        reportedBack = true;
        return rows.length;
      }
      return choice;
    };
  }
  await runMcpScreen(f.options);
  assert.deepEqual(calls, []);
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> Server +◀ Off ▶/.test(line))));
  assert.ok(f.screens.some(({screen}) => screen.rows[screen.selected] === 'Back'));
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'), 'Back must not open a confirmation');
});

for (const confirm of [false, true]) test('Off calls disable only after confirmation (' + confirm + ')', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, enter, ...(confirm ? [up] : []), enter, down, enter]);
  let disables = 0;
  f.options.api.disable = async ctx => {
    assert.equal(ctx, context);assert.equal(f.screens.at(-2).screen.title, 'Turn off MCP');
    disables++;return {status: 'ok'};
  };
  f.options.readState = async () => off;
  await runMcpScreen(f.options);
  assert.equal(disables, Number(confirm));
  const confirmation = f.screens.find(({screen}) => screen.title === 'Turn off MCP');
  assert.ok(confirmation.lines.some(line => line.includes('~/.claude.json')));
  assert.ok(confirmation.lines.some(line => line.includes('~/.codex/config.toml')));
  assert.ok(!confirmation.lines.some(line => /Gemini|Grok/.test(line)));
});

test('On confirms eligible config paths and styles the sandbox disclosure as a warning', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(off, [right, down, down, enter, up, enter, down, enter]);
  let enables = 0;
  f.options.api.enable = async ctx => {assert.equal(ctx, context);enables++;return {status: 'ok'};};
  f.options.readState = async () => on;
  await runMcpScreen(f.options);
  assert.equal(enables, 1);
  const confirmation = f.screens.find(({screen}) => screen.title === 'Turn on MCP');
  const line = confirmation.lines.findIndex(row => row.includes('outside the host CLI sandbox'));
  assert.ok(confirmation.styles.find(style => style.line === line).runs.some(run => run.role === 'warn'));
  assert.ok(confirmation.lines.some(row => row.includes('~/.claude.json')));
  assert.ok(!confirmation.lines.some(row => /Gemini|Grok/.test(row)));
});

const mainScreens = f => f.screens.filter(({screen}) => screen.title === 'MCP Server');

for (const [name, event] of [['click', click(2)], ['Enter', enter], ['Left', left], ['Right', right]]) test('Server ' + name + ' only changes the displayed value', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [event, up, enter]);
  await runMcpScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'), 'no confirmation opens');
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> Server +◀ Off ▶/.test(line))));
});

test('Apply without a change shows a notice and stays on the screen', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, down, enter, down, enter]);
  await runMcpScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'));
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('No changes to apply.'))));
});

test('changing Server clears the no-change notice', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, down, enter, up, up, right, down, down, down, enter]);
  await runMcpScreen(f.options);
  const shown = f.screens.findIndex(({lines}) => lines.some(line => line.includes('No changes to apply.')));
  const changed = f.screens.findIndex(({lines}) => lines.some(line => /Server +◀ Off ▶/.test(line)));
  assert.ok(shown >= 0 && changed > shown);
  assert.ok(!f.screens[changed].lines.some(line => line.includes('No changes to apply.')));
});

test('a confirmed Apply runs one operation and clears the changed value', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, enter, up, enter, down, enter]);
  let disables = 0;
  f.options.api.disable = async () => {disables++;return {status: 'ok'};};
  await runMcpScreen(f.options);
  assert.equal(disables, 1);
  assert.ok(mainScreens(f).at(-1).lines.some(line => /Server +◀ On ▶/.test(line)));
});

test('cancelling the confirmation keeps the changed value and the Apply selection', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, enter, enter, down, enter]);
  await runMcpScreen(f.options);
  const confirmation = f.screens.findIndex(({screen}) => screen.title === 'Turn off MCP');
  const next = f.screens.slice(confirmation).find(({screen}) => screen.title === 'MCP Server');
  assert.ok(next.lines.some(line => /Server +◀ Off ▶/.test(line)));
  assert.equal(next.screen.rows[next.screen.selected], 'Apply');
});

test('a failed operation keeps the changed value after the result page closes', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, enter, up, enter, enter, down, enter]);
  f.options.api.disable = async () => ({status: 'failed', rows: ['Could not stop.']});
  await runMcpScreen(f.options);
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('Could not stop.'))));
  assert.ok(mainScreens(f).at(-1).lines.some(line => /Server +◀ Off ▶/.test(line)));
});

test('Back discards the change and reopening shows the current server value', async () => {
  const {runMcpScreen} = await load();
  const events = [right, up, enter], f = fixture(on, events);
  await runMcpScreen(f.options);
  events.push(up, enter);
  const before = f.screens.length;
  await runMcpScreen(f.options);
  assert.ok(f.screens[before].lines.some(line => /Server +◀ On ▶/.test(line)));
});

async function realLockRun(t, lockContent, columns) {
  const {runMcpScreen} = await load();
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
  await runMcpScreen(f.options);
  assert.ok(mainScreens(f).at(-1).lines.some(line => /Server +◀ Off ▶/.test(line)));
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
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, up, up, enter]);
  await runMcpScreen(f.options);
  const [first, second] = f.screens;
  const apply = runsOf(first, lineOf(first, 'Apply')).find(run => run.role === 'actionConfirm');
  assert.deepEqual([apply.fg, apply.bold], [[52, 211, 153], true]);
  assert.ok(!runsOf(first, lineOf(first, 'Recent errors')).some(run => /^action/.test(run.role)));
  assert.equal(runsOf(first, lineOf(first, 'Back')).find(run => run.role === 'actionCancel')?.role, 'actionCancel');
  assert.ok(!runsOf(second, lineOf(second, 'Server')).some(run => /^action/.test(run.role)), 'unselected Server');
  assert.deepEqual(first.screen.rowKinds.filter(Boolean), ['confirm', 'cancel']);
});

test('the confirmation screen keeps its color', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, down, enter, up, enter, down, enter]);
  f.options.api.disable = async () => ({status: 'ok'});
  await runMcpScreen(f.options);
  assert.deepEqual(screensOf(f, 'Turn off MCP')[0].screen.rowKinds.filter(Boolean), ['danger', 'cancel']);
});

const errorsRowOf = async state => {
  const {runMcpScreen} = await load();
  const f = fixture(state, [up, enter]);
  await runMcpScreen(f.options);
  return f.screens[0].lines.find(line => line.includes('Recent errors')).trimEnd();
};
test('the Recent errors row shows the count and newest time, None, or a dash', async () => {
  assert.equal(await errorsRowOf(on), '  Recent errors       3 · newest 11m ago');
  assert.equal(await errorsRowOf(withErrors([])), '  Recent errors       None');
  assert.equal(await errorsRowOf(off), '  Recent errors       —');
  assert.equal(await errorsRowOf(unavailable('timeout')), '  Recent errors       —');
});

test('the Recent errors row follows the one-second refresh', async () => {
  const {runMcpScreen} = await load();
  let tick;
  const shown = [];
  await runMcpScreen({
    context, initialState: on, api: {collectStatus: async () => installed}, now: () => now,
    readState: async () => withErrors(twenty.slice(0, 5)),
    setInterval(callback) {tick = callback;return 1;}, clearInterval() {},
    ui: {async menu(title, rows, {formatRow}) {
      assert.deepEqual(rows, ['Server', 'Recent errors', 'Apply']);
      shown.push(formatRow('Recent errors', {selected: 0, frame: 0}));
      await tick();
      shown.push(formatRow('Recent errors', {selected: 0, frame: 0}));
      return null;
    }},
  });
  assert.deepEqual(shown, ['Recent errors       3 · newest 11m ago', 'Recent errors       5 · newest 4m ago']);
});

test('Recent errors opens its screen and Back keeps the selection, changed value and notice', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, enter, ...backFromErrors]);
  await runMcpScreen(f.options);
  const titles = f.screens.map(({screen}) => screen.title);
  assert.ok(titles.includes('Recent errors'));
  const after = f.screens.slice(titles.indexOf('Recent errors')).find(({screen}) => screen.title === 'MCP Server');
  assert.match(after.screen.rows[after.screen.selected], /^Recent errors +3 · newest/);
  assert.ok(after.lines.some(line => /Server +◀ Off ▶/.test(line)));
});

test('a notice survives the Recent errors screen and enable/disable are never called', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, down, enter, up, enter, enter, down, down, enter]);
  await runMcpScreen(f.options);
  const titles = f.screens.map(({screen}) => screen.title);
  const after = f.screens.slice(titles.indexOf('Recent errors')).find(({screen}) => screen.title === 'MCP Server');
  assert.ok(after.lines.some(line => line.includes('No changes to apply.')));
  assert.match(after.screen.rows[after.screen.selected], /^Recent errors/);
});

test('the error screen is a table with accents, a red Error and relative times', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, enter, ...backFromErrors]);
  f.setViewport({columns: 80, rows: 30});
  await runMcpScreen(f.options);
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
  const {runMcpScreen} = await load();
  const list = [
    {at: 'bad', tool: 'arc_a', platform: 'zeta', kind: 'mystery'},
    {at: '2026-12-14T14:00:00Z', tool: 'arc_b', platform: '', kind: 'server_error'},
    {at: '2026-12-14T14:00:00Z', tool: 'arc_c', platform: '\x1b[31mx', kind: 'server_error'},
  ];
  const f = fixture(withErrors(list), [down, enter, ...backFromErrors]);
  await runMcpScreen(f.options);
  const text = screensOf(f, 'Recent errors')[0].lines.join('\n');
  assert.match(text, /zeta +arc_a +mystery +—/);
  assert.match(text, /—  +arc_b +server error +14m ago/);
  assert.ok(!text.includes('\x1b'));
  assert.match(text, /\\x1bx|\\x1b\[31mx/);
});

test('twenty errors show 15 rows at 80x24, scroll by line with Back selected, and clamp', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(withErrors(twenty), [down, enter, down, down, down, wheelDown, down, down, wheelDown, up, ...backFromErrors]);
  f.setViewport({columns: 80, rows: 24});
  await runMcpScreen(f.options);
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
  const {runMcpScreen} = await load();
  const ticks = [];
  let current = withErrors(twenty);
  const fresh = [0, 1].map(index => ({at: '2026-12-14T14:11:0' + index + 'Z', tool: 'arc_n0' + index, platform: 'codex', kind: 'server_error'}));
  const f = fixture(current, [down, enter, down, down, down, async () => {
    current = withErrors([...fresh, ...twenty.slice(0, 18)]);
    await ticks.at(-1)();
  }, down, ...backFromErrors], {
    readState: async () => current, setInterval: callback => {ticks.push(callback);return 1;},
  });
  f.setViewport({columns: 80, rows: 14});
  await runMcpScreen(f.options);
  const views = screensOf(f, 'Recent errors');
  const top = view => view.lines.find(line => /arc_[tn]\d\d/.test(line)).match(/arc_[tn]\d\d/)[0];
  assert.equal(top(views[3]), 'arc_t03');
  assert.equal(top(views.at(-1)), 'arc_t04', 'offset moved with the two new rows');
});

for (const columns of [50, 40]) test('the error screen fits ' + columns + ' columns and drops When together', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, enter, ...backFromErrors]);
  f.setViewport({columns, rows: 30});
  await runMcpScreen(f.options);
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
  const {runMcpScreen} = await load();
  const f = fixture(state, [down, enter, ...backFromErrors]);
  await runMcpScreen(f.options);
  const screen = screensOf(f, 'Recent errors')[0];
  const index = lineOf(screen, text);
  assert.ok(index >= 0);
  assert.ok(runsOf(screen, index).some(run => run.role === 'muted'));
  assert.ok(!screen.lines.some(line => line.includes('Platform')));
});

const mainOf = async (state, viewport) => {
  const {runMcpScreen} = await load();
  const f = fixture(state, [up, enter]);
  f.setViewport(viewport);
  await runMcpScreen(f.options);
  return f.screens[0];
};
const activityLines = rendered => rendered.lines.filter(line => /Activity|Calls \d|Top tools|arc_|No calls|▆/.test(line));

test('80x30 matches the approved layout and colors', async () => {
  const rendered = await mainOf(on, {columns: 80, rows: 30});
  const start = lineOf(rendered, 'Grok');
  assert.deepEqual(rendered.lines.slice(start, start + 14).map(line => line.trimEnd()), [
    '  Grok       ◌ Not supported    —   —',
    '',
    '  ── Activity · last 5 min ─────────────',
    '  Calls 23        Errors 1        In flight 1',
    '',
    '  ── Top tools · since start ───────────',
    '  arc_status             64  ▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆▆',
    '  arc_record             31  ▆▆▆▆▆▆▆▆▆▆',
    '  arc_prepare_dispatch   18  ▆▆▆▆▆▆',
    '',
    '  Recent errors       3 · newest 11m ago',
    '',
    '  Apply',
    '  Back',
  ]);
  const title = runsOf(rendered, start + 2);
  assert.ok(title.some(run => run.role === 'rule') && title.some(run => run.role === 'title' && run.bold) && title.some(run => run.role === 'muted'));
  const errorsValue = runsOf(rendered, start + 3).find(run => run.role === 'error');
  assert.equal(rendered.lines[start + 3].slice(errorsValue.from, errorsValue.to), '1');
  assert.ok(runsOf(rendered, start + 6).some(run => run.role === 'rule' && rendered.lines[start + 6].slice(run.from, run.to).startsWith('▆')));
  assert.equal(rendered.screen.rows.indexOf('Apply') - rendered.screen.rows.findIndex(row => row.startsWith('Recent errors')), 2);
  assert.equal(rendered.screen.rowKinds[rendered.screen.rows.indexOf('Apply')], 'confirm');
});

test('Activity rows follow the height priority at 24, 25 and 26 rows', async () => {
  const at24 = await mainOf(on, {columns: 80, rows: 24});
  assert.deepEqual(activityLines(at24).map(line => line.trimEnd()), [
    '  ── Activity · last 5 min ─────────────', '  Calls 23        Errors 1        In flight 1',
    '  ── Top tools · since start ───────────', '  arc_status 64   arc_record 31   arc_prepare_dispatch 18',
  ]);
  assert.deepEqual(at24.screen.rows.slice(-4).map(row => row.trimEnd()), ['', 'Recent errors       3 · newest 11m ago', 'Apply', 'Back']);
  assert.equal(at24.screen.position, undefined);
  assert.ok(!activityLines(await mainOf(on, {columns: 80, rows: 25})).some(line => line.includes('▆')));
  assert.equal(activityLines(await mainOf(on, {columns: 80, rows: 26})).filter(line => line.includes('▆')).length, 3);
});

test('rows below the Activity budget drop it whole and 9 rows scroll the menu', async () => {
  const at22 = await mainOf(on, {columns: 80, rows: 22});
  assert.ok(!at22.lines.some(line => line.includes('Top tools')));
  assert.ok(at22.lines.some(line => line.includes('Calls 23')));
  const at21 = await mainOf(on, {columns: 80, rows: 21});
  assert.ok(!at21.lines.some(line => /Activity|Calls 23/.test(line)));
  assert.ok(at21.lines.some(line => line.includes('Registered')), 'fixed area stays');
  const at10 = await mainOf(on, {columns: 80, rows: 10});
  assert.deepEqual(at10.screen.rows.map(row => row.trimEnd().replace(/ +◀ On ▶$/, '')), ['Server', 'Recent errors       3 · newest 11m ago', 'Apply', 'Back']);
  assert.equal(at10.screen.position, undefined);
  const at9 = await mainOf(on, {columns: 80, rows: 9});
  assert.equal(at9.screen.rows.length, 3);
  assert.equal(at9.screen.position, '1-3/4');
});

test('Activity shows empty and unresponsive states', async () => {
  const empty = await mainOf(withErrors([], {callsByTool: {}, callsInWindow: 0, errorsInWindow: 0, inFlight: 0}), {columns: 80, rows: 30});
  assert.ok(empty.lines.some(line => line.trimEnd() === '  Calls 0         Errors 0        In flight 0'));
  const none = lineOf(empty, 'No calls yet');
  assert.ok(none > lineOf(empty, 'Top tools'));
  assert.ok(runsOf(empty, none).some(run => run.role === 'muted'));
  assert.ok(runsOf(empty, lineOf(empty, 'Calls 0')).filter(run => run.role === 'muted').length >= 3);
  const down_ = await mainOf(unavailable('timeout'), {columns: 80, rows: 30});
  assert.ok(!down_.lines.some(line => /Activity|Top tools|Calls \d/.test(line)));
});

test('bars scale to the largest count with a one-cell minimum, and ▆ is one cell', async () => {
  const {mcpScreenRows} = await load();
  assert.equal(cellWidth('▆'), 1);
  const state = withErrors([], {callsByTool: {big: 1000, mid: 500, tiny: 1}});
  const bars = mcpScreenRows(state, options).filter(row => row.includes('▆')).map(row => [...row].filter(ch => ch === '▆').length);
  assert.deepEqual(bars, [20, 10, 1]);
});

test('bar rows never use the full block, which would join adjacent bars', async () => {
  const {mcpScreenRows} = await load();
  assert.ok(!mcpScreenRows(on, options).join('\n').includes('\u2588'));
});

test('a narrow bar area falls back to the one-line form', async () => {
  const {mcpScreenRows} = await load();
  const long = 'x'.repeat(27);
  const state = withErrors([], {callsByTool: {[long]: 64, arc_record: 31}});
  const rows = mcpScreenRows(state, {...options, width: 40});
  assert.ok(!rows.some(row => row.includes('▆')));
  assert.ok(rows.includes(long + ' 64   …'));
  for (const row of rows) assert.ok([...row].reduce((sum, ch) => sum + cellWidth(ch), 0) <= 37, row);
});

test('the Calls and Errors strip keeps the error count in 40 columns', async () => {
  const {mcpScreenRows} = await load();
  const state = withErrors([], {callsInWindow: 1234567, errorsInWindow: 7654321});
  assert.ok(mcpScreenRows(state, {...options, width: 40}).some(row => row.includes('Errors 7654321')));
});

test('the main screen has no error table and no counting notice', async () => {
  const rendered = await mainOf(on, {columns: 120, rows: 40});
  assert.ok(!rendered.lines.some(line => /fell back|runtime error|server error|arc_run_dispatch/.test(line)));
  assert.ok(!rendered.screen.notices?.length);
});

// Blank lines are the lowest priority: they appear only from rows the content leaves unused.
const blankAround = rendered => {
  const rows = rendered.screen.rows.map(row => row.trimEnd());
  const before = label => rows.findIndex(row => row.includes(label));
  return {
    activity: rows[before('Activity') - 1] === '', tools: rows[before('Top tools') - 1] === '',
    apply: rows[rows.indexOf('Apply') - 1] === '',
  };
};

test('blank lines use only rows the content leaves over and never remove content', async () => {
  const expected = new Map([
    [24, [false, false, false]], [25, [true, false, false]], [26, [false, false, false]], [27, [true, false, false]],
    [28, [true, true, false]], [29, [true, true, true]], [30, [true, true, true]],
  ]);
  let previous = 0;
  for (const [rows, flags] of expected) {
    const rendered = await mainOf(on, {columns: 80, rows});
    const {activity, tools, apply} = blankAround(rendered);
    assert.deepEqual([activity, tools, apply], flags, 'rows ' + rows);
    assert.ok(rendered.lines.length <= rows, 'rows ' + rows);
    assert.equal(rendered.screen.position, undefined, 'rows ' + rows);
    const content = rendered.lines.filter(line => /Activity|Calls \d|Top tools|arc_|▆|Recent errors|Apply|Back/.test(line)).length;
    assert.ok(content >= previous, 'rows ' + rows);
    previous = content;
  }
});

test('the 80x24 screen keeps every content row without blank lines', async () => {
  const at24 = await mainOf(on, {columns: 80, rows: 24});
  const start = lineOf(at24, 'Grok');
  assert.deepEqual(at24.lines.slice(start, start + 8).map(line => line.trimEnd()), [
    '  Grok       ◌ Not supported    —   —',
    '  ── Activity · last 5 min ─────────────',
    '  Calls 23        Errors 1        In flight 1',
    '  ── Top tools · since start ───────────',
    '  arc_status 64   arc_record 31   arc_prepare_dispatch 18',
    '',
    '  Recent errors       3 · newest 11m ago',
    '  Apply',
  ]);
});

test('the menu gap between Recent errors and Apply is skipped by arrows and clicks', async () => {
  const {runMcpScreen} = await load();
  const viewport = {columns: 80, rows: 30};
  const first = await mainOf(on, viewport);
  const errors = lineOf(first, 'Recent errors');
  const f = fixture(on, [down, down, click(errors + 1), click(errors + 2), click(errors + 3)]);
  f.setViewport(viewport);
  await runMcpScreen(f.options);
  const shown = mainScreens(f);
  assert.deepEqual(shown.slice(0, 3).map(({screen}) => screen.rows[screen.selected].trimEnd().replace(/ +◀ On ▶$/, '')),
    ['Server', 'Recent errors       3 · newest 11m ago', 'Apply']);
  assert.equal(shown[2].lines[errors + 1].trim(), '', 'the gap line is empty');
  assert.ok(shown.slice(3).some(({lines}) => lines.some(line => line.includes('No changes to apply.'))), 'Apply was clicked, the gap was not');
  assert.ok(shown.every(({screen}) => screen.title === 'MCP Server'), 'the gap click opens nothing');
});
