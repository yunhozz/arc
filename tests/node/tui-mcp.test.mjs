import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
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

test('[A] shows server, per-platform calls, activity, top three tools, errors and counting disclosure', async () => {
  const {mcpScreenRows} = await load();
  const rows = mcpScreenRows(on, options);
  assert.deepEqual(rows.slice(0, 3), [
    'Address             127.0.0.1:51790', 'Health              ● Responding (3 ms)', 'Version · Uptime    0.8.0 · 2h 14m',
  ]);
  assert.ok(rows.includes('Activity   In flight 1 · Last 5 min 23 · Errors 1'));
  assert.ok(rows.includes('Top tools  arc_status 64 · arc_record 31 · arc_prepare_dispatch 18'));
  assert.match(rows.join('\n'), /arc_run_dispatch +timeout\n.*arc_status +runtime error\n.*arc_record +server error/);
  assert.equal(rows.at(-1), 'Calls that fell back to direct node calls are not counted.');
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
      'Orchestrator will use direct node calls. Running work is not affected.',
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
    nextEvent: async () => events.shift() ?? {name: 'eof'},
    setBusy() {},
    discardInput() {},
  };
  const ui = createTuiInterface(session);
  return {screens, setViewport: value => {viewport = value;}, options: {ui, context, api, initialState: state, readState: async () => state,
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
  assert.match(rendered.lines[2], /^> Server +< On >/);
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
  const f = fixture(on, [right, down, down, enter]);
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
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> Server +< Off >/.test(line))));
  assert.ok(f.screens.some(({screen}) => screen.rows[screen.selected] === 'Back'));
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'), 'Back must not open a confirmation');
});

for (const confirm of [false, true]) test('Off calls disable only after confirmation (' + confirm + ')', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, enter, ...(confirm ? [up] : []), enter, down, enter]);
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
  const f = fixture(off, [right, down, enter, up, enter, down, enter]);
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

test('a full error history leaves the counting disclosure visible in a 24-row terminal', async () => {
  const {runMcpScreen} = await load();
  const activity = {...on.status.activity, recentErrors: Array(20).fill(on.status.activity.recentErrors[0])};
  const f = fixture({...on, status: {...on.status, activity}}, [up, enter]);
  f.setViewport({columns: 80, rows: 24});
  await runMcpScreen(f.options);
  assert.ok(f.screens[0].lines.includes('  Calls that fell back to direct node calls are not counted.'));
});

const mainScreens = f => f.screens.filter(({screen}) => screen.title === 'MCP Server');

for (const [name, event] of [['click', click(2)], ['Enter', enter], ['Left', left], ['Right', right]]) test('Server ' + name + ' only changes the displayed value', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [event, up, enter]);
  await runMcpScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'), 'no confirmation opens');
  assert.ok(f.screens.some(({lines}) => lines.some(line => /^> Server +< Off >/.test(line))));
});

test('Apply without a change shows a notice and stays on the screen', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, enter, down, enter]);
  await runMcpScreen(f.options);
  assert.ok(f.screens.every(({screen}) => screen.title === 'MCP Server'));
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('No changes to apply.'))));
});

test('changing Server clears the no-change notice', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [down, enter, up, right, down, down, enter]);
  await runMcpScreen(f.options);
  const shown = f.screens.findIndex(({lines}) => lines.some(line => line.includes('No changes to apply.')));
  const changed = f.screens.findIndex(({lines}) => lines.some(line => /Server +< Off >/.test(line)));
  assert.ok(shown >= 0 && changed > shown);
  assert.ok(!f.screens[changed].lines.some(line => line.includes('No changes to apply.')));
});

test('a confirmed Apply runs one operation and clears the changed value', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, enter, up, enter, down, enter]);
  let disables = 0;
  f.options.api.disable = async () => {disables++;return {status: 'ok'};};
  await runMcpScreen(f.options);
  assert.equal(disables, 1);
  assert.ok(mainScreens(f).at(-1).lines.some(line => /Server +< On >/.test(line)));
});

test('cancelling the confirmation keeps the changed value and the Apply selection', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, enter, enter, down, enter]);
  await runMcpScreen(f.options);
  const confirmation = f.screens.findIndex(({screen}) => screen.title === 'Turn off MCP');
  const next = f.screens.slice(confirmation).find(({screen}) => screen.title === 'MCP Server');
  assert.ok(next.lines.some(line => /Server +< Off >/.test(line)));
  assert.equal(next.screen.rows[next.screen.selected], 'Apply');
});

test('a failed operation keeps the changed value after the result page closes', async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [right, down, enter, up, enter, enter, down, enter]);
  f.options.api.disable = async () => ({status: 'failed', rows: ['Could not stop.']});
  await runMcpScreen(f.options);
  assert.ok(f.screens.some(({lines}) => lines.some(line => line.includes('Could not stop.'))));
  assert.ok(mainScreens(f).at(-1).lines.some(line => /Server +< Off >/.test(line)));
});

test('Back discards the change and reopening shows the current server value', async () => {
  const {runMcpScreen} = await load();
  const events = [right, up, enter], f = fixture(on, events);
  await runMcpScreen(f.options);
  events.push(up, enter);
  const before = f.screens.length;
  await runMcpScreen(f.options);
  assert.ok(f.screens[before].lines.some(line => /Server +< On >/.test(line)));
});

for (const rows of [24, 9]) test('the bottom rows at height ' + rows + ' are ' + (rows === 24 ? 'blank, Apply, Back' : 'Server, Apply, Back'), async () => {
  const {runMcpScreen} = await load();
  const f = fixture(on, [up, enter]);
  f.setViewport({columns: 80, rows});
  await runMcpScreen(f.options);
  const {screen, lines} = f.screens[0];
  assert.deepEqual(screen.rows.slice(-3).map(row => row.trimEnd().replace(/ +< On >$/, '')), rows === 24 ? ['', 'Apply', 'Back'] : ['Server', 'Apply', 'Back']);
  if (rows === 9) assert.equal(screen.rows.length, 3);
  assert.equal(screen.position, undefined);
  for (const label of ['Server', 'Apply', 'Back']) assert.ok(lines.some(line => line.includes(label)), label);
});
