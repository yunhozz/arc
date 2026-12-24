import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as mcpService from '../../lib/installer/mcp-service.mjs';
import { jobOpen, jobProcessIds, jobTerminate, loadNative, resolveNativeExecutable } from '../../lib/safe-fs/native.mjs';
import { WINDOWS_BASE_ENV } from './fixtures/system-path.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
import {
  choosePort, createServiceManager, renderLaunchAgent, renderSystemdUnit, serviceLayout,
  waitForHealth,
} from '../../lib/installer/mcp-service.mjs';

function tempHome(t) {
  const userHome = mkdtempSync(path.join(tmpdir(), 'arc-mcp-service-'));
  t.after(() => removeTree(userHome));
  return userHome;
}

function unitInputs(userHome) {
  return {
    nodePath: '/opt/bin/node',
    entry: `${userHome}/.arc/mcp/server/lib/mcp/server.mjs`,
    logFile: `${userHome}/.arc/mcp/logs/server.log`,
  };
}

function service(t, platform, respond = () => 0) {
  const userHome = tempHome(t);
  const env = { HOME: userHome };
  const calls = [];
  let elapsed = 0;
  const manager = createServiceManager({
    platform, uid: 123, userHome, env,
    clock: () => elapsed,
    sleep: async ms => { elapsed += ms; },
    run: async (file, args, { env: commandEnv, timeout }) => {
      assert.equal(commandEnv, env);
      calls.push([file, ...args]);
      const result = respond(args, elapsed, timeout);
      return typeof result === 'number' ? { code: result } : result;
    },
  });
  return { userHome, manager, calls };
}

const plistPath = userHome => path.join(userHome, 'Library', 'LaunchAgents', 'dev.arc.mcp.plist');
const systemdPath = userHome => path.join(userHome, '.config', 'systemd', 'user', 'arc-mcp.service');

const notLoaded = { code: 113, stderr: 'Could not find service "dev.arc.mcp" in domain for user gui: 123' };

test('launchagent render', t => {
  const { nodePath, entry, logFile } = unitInputs(tempHome(t));
  const plist = renderLaunchAgent({ nodePath, entry, logFile });
  assert.ok(plist.includes('<key>Label</key>\n  <string>dev.arc.mcp</string>'));
  assert.ok(plist.includes(`<string>${nodePath}</string>\n    <string>${entry}</string>`));
  for (const key of ['RunAtLoad', 'KeepAlive']) {
    assert.ok(plist.includes(`<key>${key}</key>\n  <true/>`));
  }
  for (const key of ['StandardOutPath', 'StandardErrorPath']) {
    assert.ok(plist.includes(`<key>${key}</key>\n  <string>${logFile}</string>`));
  }
  assert.ok(renderLaunchAgent({ nodePath: '/a&b/node', entry, logFile }).includes('/a&amp;b/node'));
});

test('systemd render', () => {
  // A fixed POSIX home: systemd runs only there, and it quotes the backslashes of a Windows path.
  const { nodePath, entry } = unitInputs('/home/arc');
  const unit = renderSystemdUnit({ nodePath, entry });
  for (const line of [`ExecStart=${nodePath} ${entry}`, 'Restart=on-failure', 'RestartSec=2']) {
    assert.ok(unit.split('\n').includes(line));
  }
  assert.ok(unit.includes('[Install]\nWantedBy=default.target'));
  assert.ok(renderSystemdUnit({ nodePath: '/opt/Node JS/node', entry })
    .includes(`ExecStart="/opt/Node JS/node" ${entry}\n`));
  assert.ok(renderSystemdUnit({ nodePath: '/opt/$node/node', entry: `${entry}/$name%` })
    .includes(`ExecStart=/opt/$node/node ${entry}/$$name%%\n`));
});

test('xdg unit path', t => {
  const userHome = tempHome(t);
  assert.deepEqual(serviceLayout({ platform: 'linux', userHome, env: { XDG_CONFIG_HOME: '/x' } }),
    { kind: 'systemd', unitPath: path.join('/x', 'systemd', 'user', 'arc-mcp.service') });
  assert.equal(serviceLayout({ platform: 'linux', userHome, env: { XDG_CONFIG_HOME: '' } }).unitPath,
    systemdPath(userHome));
});

test('launchd starts an unloaded agent by enabling it before bootstrap', async t => {
  const { userHome, manager, calls } = service(t, 'darwin', args => args[0] === 'print' ? notLoaded : 0);
  assert.deepEqual(await manager.start(), { ok: true });
  assert.deepEqual(calls, [
    ['launchctl', 'enable', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'bootstrap', 'gui/123', plistPath(userHome)],
  ]);
});

test('launchd starts a loaded agent by enabling it before kickstart', async t => {
  const { manager, calls } = service(t, 'darwin');
  assert.deepEqual(await manager.start(), { ok: true });
  assert.deepEqual(calls, [
    ['launchctl', 'enable', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'kickstart', '-k', 'gui/123/dev.arc.mcp'],
  ]);
});

for (const [state, loaded, bootoutCode] of [
  ['loaded', true, 0], ['unloaded', false, 0], ['unloaded after print', true, 3],
]) {
  test('launchd restart bootstraps the plist when the agent is ' + state, async t => {
    let bootedOut = false;
    const { userHome, manager, calls } = service(t, 'darwin', args => {
      if (args[0] === 'print') return loaded && !bootedOut ? 0 : notLoaded;
      if (args[0] === 'bootout') bootedOut = true;
      if (args[0] === 'bootout' && bootoutCode) {
        return { code: bootoutCode, stderr: 'Boot-out failed: 3: No such process' };
      }
      return 0;
    });
    assert.deepEqual(await manager.restart(), { ok: true });
    assert.deepEqual(calls, [
      ['launchctl', 'enable', 'gui/123/dev.arc.mcp'],
      ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
      ...(loaded ? [
        ['launchctl', 'bootout', 'gui/123/dev.arc.mcp'],
        ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
      ] : []),
      ['launchctl', 'bootstrap', 'gui/123', plistPath(userHome)],
    ]);
  });
}

for (const action of ['start', 'restart']) {
  test('launchd ' + action + ' reports a print failure without bootstrapping', async t => {
    const { userHome, manager, calls } = service(t, 'darwin', args =>
      args[0] === 'print' ? { code: 113, stderr: 'Could not find domain for user gui: 123' } : 0);
    const command = ['launchctl', 'print', 'gui/123/dev.arc.mcp'];
    assert.deepEqual(await manager[action](), {
      ok: false, reason: 'command_failed', command, exitCode: 113,
      path: plistPath(userHome),
    });
    assert.deepEqual(calls, [
      ['launchctl', 'enable', 'gui/123/dev.arc.mcp'],
      command,
    ]);
  });
}

test('launchd restart stops before bootout or bootstrap when enable fails', async t => {
  const { userHome, manager, calls } = service(t, 'darwin', args => args[0] === 'enable' ? 5 : notLoaded);
  const command = ['launchctl', 'enable', 'gui/123/dev.arc.mcp'];
  assert.deepEqual(await manager.restart(), {
    ok: false, reason: 'command_failed', command, exitCode: 5,
    path: plistPath(userHome),
  });
  assert.deepEqual(calls, [command]);
});

test('launchd restart waits for a delayed unload before bootstrapping', async t => {
  let bootedOut = false;
  const probes = [];
  const { manager, calls } = service(t, 'darwin', (args, elapsed, timeout) => {
    if (args[0] === 'bootout') bootedOut = true;
    if (args[0] === 'print' && bootedOut) {
      probes.push([elapsed, timeout]);
      return elapsed >= 400 ? notLoaded : 0;
    }
    return 0;
  });
  assert.deepEqual(await manager.restart(), { ok: true });
  assert.deepEqual(probes, [[0, 5000], [200, 4800], [400, 4600]]);
  assert.equal(calls.at(-1)[1], 'bootstrap');
});

test('launchd restart reports unload_timeout when the agent stays loaded', async t => {
  const probeTimes = [];
  const { userHome, manager, calls } = service(t, 'darwin', (args, elapsed) => {
    if (args[0] === 'print') probeTimes.push(elapsed);
    return 0;
  });
  assert.deepEqual(await manager.restart(), {
    ok: false, reason: 'unload_timeout', command: ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
    exitCode: 0, path: plistPath(userHome),
  });
  assert.deepEqual(probeTimes, [0, ...Array.from({ length: 25 }, (_, index) => index * 200)]);
  assert.equal(calls.some(call => call[1] === 'bootstrap'), false);
});

test('launchd restart reports other print failures while waiting for unload', async t => {
  let bootedOut = false;
  const { userHome, manager, calls } = service(t, 'darwin', args => {
    if (args[0] === 'bootout') bootedOut = true;
    return args[0] === 'print' && bootedOut ? { code: 5, stderr: 'Input/output error' } : 0;
  });
  const command = ['launchctl', 'print', 'gui/123/dev.arc.mcp'];
  assert.deepEqual(await manager.restart(), {
    ok: false, reason: 'command_failed', command, exitCode: 5,
    path: plistPath(userHome),
  });
  assert.deepEqual(calls, [
    ['launchctl', 'enable', 'gui/123/dev.arc.mcp'], command,
    ['launchctl', 'bootout', 'gui/123/dev.arc.mcp'], command,
  ]);
});

test('launchd restart reports a bootout error and does not bootstrap', async t => {
  const { userHome, manager, calls } = service(t, 'darwin', args =>
    args[0] === 'bootout' ? { code: 5, stderr: 'Boot-out failed: 5: Input/output error' } : 0);
  const command = ['launchctl', 'bootout', 'gui/123/dev.arc.mcp'];
  assert.deepEqual(await manager.restart(), {
    ok: false, reason: 'command_failed', command, exitCode: 5,
    path: plistPath(userHome),
  });
  assert.deepEqual(calls, [
    ['launchctl', 'enable', 'gui/123/dev.arc.mcp'], ['launchctl', 'print', 'gui/123/dev.arc.mcp'], command,
  ]);
});

test('launchd stops and disables an agent even if it is already unloaded', async t => {
  const { manager, calls } = service(t, 'darwin', args =>
    args[0] === 'bootout' ? { code: 3, stderr: 'Boot-out failed: 3: No such process' } : 0);
  assert.deepEqual(await manager.stop(), { ok: true });
  assert.deepEqual(calls, [
    ['launchctl', 'bootout', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'disable', 'gui/123/dev.arc.mcp'],
  ]);
});

test('systemd command sequences', async t => {
  const { manager, calls } = service(t, 'linux');
  assert.deepEqual(await manager.start(), { ok: true });
  assert.deepEqual(await manager.restart(), { ok: true });
  assert.deepEqual(await manager.stop(), { ok: true });
  assert.deepEqual(calls, [
    ['systemctl', '--user', 'show-environment'],
    ['systemctl', '--user', 'daemon-reload'],
    ['systemctl', '--user', 'enable', '--now', 'arc-mcp.service'],
    ['systemctl', '--user', 'show-environment'],
    ['systemctl', '--user', 'daemon-reload'],
    ['systemctl', '--user', 'restart', 'arc-mcp.service'],
    ['systemctl', '--user', 'show-environment'],
    ['systemctl', '--user', 'disable', '--now', 'arc-mcp.service'],
  ]);
});

test('write and remove unit files in a temporary home', async t => {
  for (const platform of ['darwin', 'linux']) {
    const { userHome, manager, calls } = service(t, platform);
    const inputs = unitInputs(userHome);
    const { unitPath } = serviceLayout({ platform, userHome, env: {} });
    assert.deepEqual(await manager.write(inputs), { ok: true });
    const render = platform === 'darwin' ? renderLaunchAgent : renderSystemdUnit;
    assert.equal(readFileSync(unitPath, 'utf8'), render(inputs));
    assert.deepEqual(await manager.remove(), { ok: true });
    assert.throws(() => readFileSync(unitPath, 'utf8'), { code: 'ENOENT' });
    assert.deepEqual(await manager.remove(), { ok: true });
    assert.deepEqual(calls, []);
  }
});

test('service_manager_unavailable', async t => {
  for (const action of ['start', 'restart', 'stop']) {
    const { userHome, manager, calls } = service(t, 'linux', () => 1);
    const command = ['systemctl', '--user', 'show-environment'];
    assert.deepEqual(await manager[action](), {
      ok: false, reason: 'service_manager_unavailable', command, exitCode: 1,
      path: systemdPath(userHome),
    });
    assert.deepEqual(calls, [command]);
  }
});

test('command failure reports command, exit code, path', async t => {
  const { userHome, manager, calls } = service(t, 'linux', args => args[1] === 'daemon-reload' ? 7 : 0);
  const command = ['systemctl', '--user', 'daemon-reload'];
  assert.deepEqual(await manager.start(), {
    ok: false, reason: 'command_failed', command, exitCode: 7,
    path: systemdPath(userHome),
  });
  assert.deepEqual(calls, [['systemctl', '--user', 'show-environment'], command]);
});

test('health_timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const attempts = [];
  const pending = waitForHealth({ port: 51790, token: 'test-token', fetchImpl: async () => {
    attempts.push(Date.now());
    throw new Error('ECONNREFUSED');
  } });
  let result;
  const settled = pending.then(value => { result = value; });
  for (let elapsed = 0; elapsed < 4800; elapsed += 200) {
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(200);
  }
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(199);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result, undefined);
  t.mock.timers.tick(1);
  await settled;
  assert.equal(result, false);
  assert.deepEqual(attempts, Array.from({ length: 25 }, (_, index) => index * 200));
});

test('health requires HTTP 200 and sends the bearer token', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const statuses = [204, 200];
  const requests = [];
  const pending = waitForHealth({ port: 51795, token: 'test-token', fetchImpl: async (url, options) => {
    requests.push([url, options.headers.Authorization, options.redirect]);
    return { status: statuses.shift() };
  } });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(200);
  assert.equal(await pending, true);
  const request = ['http://127.0.0.1:51795/arc/status', 'Bearer test-token', 'error'];
  assert.deepEqual(requests, [request, request]);
});

test('health deadline aborts a pending fetch', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let signal;
  const pending = waitForHealth({ port: 51790, token: 'test-token', fetchImpl: (_url, options) => {
    signal = options.signal;
    return new Promise(() => {});
  } });
  t.mock.timers.tick(5000);
  assert.equal(await pending, false);
  assert.equal(signal.aborted, true);
});

test('port fallback', async () => {
  const attempts = [];
  assert.equal(await choosePort({ isListenable: async port => {
    attempts.push(port);
    return port === 51792;
  } }), 51792);
  assert.deepEqual(attempts, [51790, 51791, 51792]);
  assert.equal(await choosePort({ isListenable: async () => false }), null);
});

test('recorded port kept', async () => {
  assert.equal(await choosePort({ recorded: 51795, isListenable: async () => true }), 51795);
});

test('recorded port held by own server is kept', async () => {
  assert.equal(await choosePort({
    recorded: 51795, isListenable: async () => false, isOwnServer: async port => port === 51795,
  }), 51795);
});

const supervisorFile = fileURLToPath(new URL('../../lib/mcp/supervisor.mjs', import.meta.url));
const loadSupervisor = () => import('../../lib/mcp/supervisor.mjs');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function realHome(t) {
  const userHome = realpathSync(mkdtempSync(path.join(tmpdir(), 'arc-mcp-service-')));
  t.after(() => removeTree(userHome));
  return userHome;
}

for (const [codes, waits] of [[[1, null, 0], [2000, 2000]], [[0], []]]) {
  test(`supervisor restarts the server until it exits 0: ${JSON.stringify(codes)}`, async () => {
    const { superviseServer, RESTART_DELAY_MS } = await loadSupervisor();
    assert.equal(RESTART_DELAY_MS, 2000);
    const pending = [...codes];
    const spawned = [];
    const slept = [];
    const code = await superviseServer({ nodePath: '/n', entry: '/e' }, {
      stdio: 'ignore',
      sleep: async ms => { slept.push(ms); },
      spawn(file, args, options) {
        spawned.push([file, args, options.stdio]);
        const child = new EventEmitter();
        const next = pending.shift();
        setImmediate(() => child.emit('exit', next, next === null ? 'SIGKILL' : null));
        return child;
      },
    });
    assert.equal(code, 0);
    assert.deepEqual(spawned, codes.map(() => ['/n', ['/e'], 'ignore']));
    assert.deepEqual(slept, waits);
  });
}

test('supervisor restarts the server when spawn throws', async () => {
  const { superviseServer } = await loadSupervisor();
  const slept = [];
  let spawned = 0;
  const code = await superviseServer({ nodePath: '/n', entry: '/e' }, {
    sleep: async ms => { slept.push(ms); },
    spawn() {
      spawned += 1;
      if (spawned === 1) throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' });
      const child = new EventEmitter();
      setImmediate(() => child.emit('exit', 0, null));
      return child;
    },
  });
  assert.equal(code, 0);
  assert.equal(spawned, 2);
  assert.deepEqual(slept, [2000]);
});

test('supervisor script exits 2 unless the three paths are absolute', async t => {
  const userHome = realHome(t);
  const serviceFile = path.join(userHome, 'service.json');
  const valid = { nodePath: process.execPath, entry: path.join(userHome, 'e.mjs'), logFile: path.join(userHome, 'l.log') };
  writeFileSync(valid.entry, '');
  for (const key of Object.keys(valid)) {
    writeFileSync(serviceFile, JSON.stringify({ ...valid, [key]: 'relative' }));
    assert.equal(spawnSync(process.execPath, [supervisorFile, serviceFile]).status, 2, key);
  }
  assert.equal(spawnSync(process.execPath, [supervisorFile, path.join(userHome, 'missing.json')]).status, 2);
});

test('supervisor script appends server output to logFile and follows a rotated log', async t => {
  const userHome = realHome(t);
  const serviceFile = path.join(userHome, 'service.json');
  const logFile = path.join(userHome, 'server.log');
  const entry = path.join(userHome, 'entry.mjs');
  // The first run renames the log while its own output handle is open, as the server's rotation does.
  writeFileSync(entry, `import fs from 'node:fs';
const log = ${JSON.stringify(logFile)};
const again = fs.existsSync(log + '.1');
fs.writeSync(1, again ? 'second-out\\n' : 'first-out\\n');
fs.writeSync(2, again ? 'second-err\\n' : 'first-err\\n');
if (!again) { fs.renameSync(log, log + '.1'); process.exitCode = 1; }
`);
  writeFileSync(serviceFile, JSON.stringify({ nodePath: process.execPath, entry, logFile }));
  const result = spawnSync(process.execPath, [supervisorFile, serviceFile], { timeout: 30000 });
  assert.equal(result.status, 0, String(result.stderr));
  assert.equal(readFileSync(logFile + '.1', 'utf8'), 'first-out\nfirst-err\n');
  assert.equal(readFileSync(logFile, 'utf8'), 'second-out\nsecond-err\n');
});

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const REG = 'C:\\Windows\\System32\\reg.exe';

// A Windows service manager whose Job objects, launcher process and reg.exe are stand-ins.
function windows(t, {
  env = { SystemRoot: 'C:\\Windows' }, reg = () => 0, launch = 'running', resolve, lingering = 1, openError,
  homeLength,
} = {}) {
  const base = realHome(t);
  const userHome = homeLength ? path.join(base, 'x'.repeat(homeLength - base.length - 1)) : base;
  mkdirSync(userHome, { recursive: true });
  const launcherSource = path.join(userHome, 'arc-launcher.exe');
  writeFileSync(launcherSource, 'launcher-v1');
  const serviceDir = path.join(userHome, '.arc', 'mcp', 'service');
  const serviceFile = path.join(serviceDir, 'service.json');
  const argsFile = path.join(serviceDir, 'launcher.args');
  const launcherName = bytes => `arc-launcher-${sha256(bytes).slice(0, 12)}.exe`;
  const jobs = new Map();
  const events = [];
  const spawns = [];
  const calls = [];
  const opened = [];
  let handles = 0;
  let elapsed = 0;
  const native = {
    resolveNativeExecutable(id) {
      assert.equal(id, 'arc-launcher');
      return resolve ? resolve() : launcherSource;
    },
    jobOpen(name) {
      opened.push(name);
      if (openError) throw Object.assign(new Error('open'), { code: openError });
      if (!jobs.has(name)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      handles += 1;
      return { name, closed: false };
    },
    jobProcessIds: job => jobs.get(job.name)?.pids ?? [],
    jobTerminate(job) {
      events.push('terminate');
      Object.assign(jobs.get(job.name), { pids: [], releaseIn: lingering });
    },
    jobClose(job) {
      assert.equal(job.closed, false);
      job.closed = true;
      handles -= 1;
    },
  };
  const manager = createServiceManager({
    platform: 'win32', userHome, env, native,
    clock: () => elapsed,
    sleep: async ms => {
      elapsed += ms;
      for (const [name, job] of jobs) if (job.releaseIn !== undefined && --job.releaseIn <= 0) jobs.delete(name);
    },
    run: async (file, args, options) => {
      assert.equal(options.env, env);
      calls.push([file, ...args]);
      return { code: reg(args) };
    },
    spawnDetached(file, args, options) {
      events.push('spawn');
      spawns.push({ file, args, options });
      const child = new EventEmitter();
      child.unref = () => {};
      // Like the launcher, which reads the Job name from launcher.args beside itself.
      const jobName = readFileSync(path.join(path.dirname(file), 'launcher.args'), 'utf16le').split(' ')[1];
      if (launch === 'running') {
        assert.equal(jobs.has(jobName), false, 'spawned while the Job name still existed');
        jobs.set(jobName, { pids: [1, 2] });
      } else if (launch !== 'silent') {
        queueMicrotask(() => child.emit('exit', launch, null));
      }
      return child;
    },
  });
  t.after(() => assert.equal(handles, 0, 'every Job handle is closed'));
  const inputs = {
    nodePath: path.join(userHome, 'node'),
    entry: path.join(userHome, '.arc', 'mcp', 'server', 'lib', 'mcp', 'server.mjs'),
    logFile: path.join(userHome, '.arc', 'mcp', 'logs', 'server.log'),
  };
  const serviceJson = () => JSON.parse(readFileSync(serviceFile, 'utf8'));
  return {
    userHome, manager, calls, spawns, events, jobs, inputs, serviceDir, serviceFile, serviceJson, launcherSource,
    argsFile, launcherName, opened, native, elapsed: () => elapsed,
  };
}

const failed = (w, reason, command = [], exitCode = null) => ({ ok: false, reason, command, exitCode, path: w.serviceFile });

const SERVICE_DAMAGE = [
  ['missing', w => rmSync(w.serviceFile)],
  ['corrupt', w => writeFileSync(w.serviceFile, '{broken')],
];

test('windows service layout and Run command', t => {
  const userHome = tempHome(t);
  assert.deepEqual(serviceLayout({ platform: 'win32', userHome }), {
    kind: 'windows-run', unitPath: path.join(userHome, '.arc', 'mcp', 'service', 'service.json'),
    runKey: RUN_KEY, runValue: 'ARC MCP',
  });
  assert.equal(mcpService.renderRunCommand({ launcher: 'C:\\a b\\l.exe' }), '"C:\\a b\\l.exe"');
  assert.equal(mcpService.renderLauncherArgs({
    jobName: 'Local\\arc-job-mcp-00', nodePath: "C:\\%x%\\node.exe",
    supervisor: "C:\\'한글'\\supervisor.mjs", serviceFile: 'C:\\s\\service.json',
  }), '--job Local\\arc-job-mcp-00 --no-window -- "C:\\%x%\\node.exe" "C:\\\'한글\'\\supervisor.mjs" "C:\\s\\service.json"');
});

test('windows Run value stays within 259 characters for a 20-character user name', () => {
  const home = `C:\\Users\\${'u'.repeat(20)}`;
  const launcher = `${home}\\.arc\\mcp\\service\\arc-launcher-0123456789ab.exe`;
  assert.ok(mcpService.renderRunCommand({ launcher }).length <= 259);
});

test('windows write records a 259-character Run value with a long nvm Node path', async t => {
  // Quotes (2), "/.arc/mcp/service/" (18) and the hashed launcher name (29) around the home.
  const w = windows(t, { homeLength: 259 - 2 - 18 - 29 });
  const nodePath = `C:\\Users\\${'u'.repeat(20)}\\AppData\\Roaming\\nvm\\v22.14.0\\node.exe`;
  assert.deepEqual(await w.manager.write({ ...w.inputs, nodePath }), { ok: true });
  const value = w.calls[0][w.calls[0].indexOf('/d') + 1];
  assert.equal(value, mcpService.renderRunCommand(w.serviceJson()));
  assert.equal(value.length, 259);
});

test('windows write refuses a Run value over 259 characters without running reg add', async t => {
  const w = windows(t, { homeLength: 260 - 2 - 18 - 29 });
  assert.deepEqual(await w.manager.write(w.inputs), failed(w, 'registry_write_failed'));
  assert.deepEqual(w.calls, []);
});

test('windows write copies the launcher, records service.json and adds the Run value', async t => {
  const w = windows(t);
  assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
  assert.equal(w.elapsed(), 0);
  const config = w.serviceJson();
  const launcher = path.join(w.serviceDir, w.launcherName('launcher-v1'));
  const supervisor = path.join(path.dirname(w.inputs.entry), 'supervisor.mjs');
  assert.match(config.jobName, /^Local\\arc-job-mcp-[0-9a-f]{16}$/);
  assert.deepEqual(config, { launcher, nodePath: w.inputs.nodePath, supervisor, entry: w.inputs.entry,
    logFile: w.inputs.logFile, jobName: config.jobName });
  assert.equal(readFileSync(launcher, 'utf8'), 'launcher-v1');
  // UTF-16LE without a BOM.
  assert.deepEqual(readFileSync(w.argsFile), Buffer.from(
    `--job ${config.jobName} --no-window -- "${w.inputs.nodePath}" "${supervisor}" "${w.serviceFile}"`, 'utf16le'));
  assert.deepEqual(w.calls, [[REG, 'add', RUN_KEY, '/v', 'ARC MCP', '/t', 'REG_SZ', '/d',
    `"${launcher}"`, '/f']]);
  assert.equal(statSync(path.dirname(w.inputs.logFile)).isDirectory(), true);
  if (process.platform !== 'win32') {
    for (const directory of [w.serviceDir, path.dirname(w.inputs.logFile)]) {
      assert.equal(statSync(directory).mode & 0o777, 0o700, directory);
    }
  }
  const { ino } = statSync(launcher, { bigint: true });
  assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
  assert.equal(statSync(launcher, { bigint: true }).ino, ino, 'an identical launcher is not copied again');
  assert.equal(w.serviceJson().jobName, config.jobName);
  writeFileSync(w.serviceFile, JSON.stringify({ ...config, jobName: 'Local\\other' }));
  assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
  assert.equal(w.serviceJson().jobName, config.jobName);
});

test('windows write refuses other bytes under the launcher name and a launcher that does not verify', async t => {
  const w = windows(t);
  const launcher = path.join(w.serviceDir, w.launcherName('launcher-v1'));
  assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
  writeFileSync(launcher, 'tampered');
  w.calls.length = 0;
  assert.deepEqual(await w.manager.write(w.inputs), failed(w, 'launcher_unavailable'));
  assert.equal(readFileSync(launcher, 'utf8'), 'tampered');
  assert.deepEqual(w.calls, []);
  // Without service.json and launcher.args, a launcher that can be deleted is not running and is copied again.
  const unrecorded = windows(t);
  const copy = path.join(unrecorded.serviceDir, unrecorded.launcherName('launcher-v1'));
  mkdirSync(unrecorded.serviceDir, { recursive: true });
  writeFileSync(copy, 'tampered');
  assert.deepEqual(await unrecorded.manager.write(unrecorded.inputs), { ok: true });
  assert.equal(readFileSync(copy, 'utf8'), 'launcher-v1');
  const missing = windows(t, { resolve: () => { throw new Error('unavailable'); } });
  assert.deepEqual(await missing.manager.write(missing.inputs), failed(missing, 'launcher_unavailable'));
  assert.equal(existsSync(missing.serviceFile), false);
});

test('windows write reports unit and registry failures', async t => {
  const blocked = windows(t);
  mkdirSync(blocked.serviceFile, { recursive: true });
  assert.deepEqual(await blocked.manager.write(blocked.inputs), failed(blocked, 'unit_write_failed'));
  assert.deepEqual(blocked.calls, []);
  const unargued = windows(t);
  mkdirSync(unargued.argsFile, { recursive: true });
  assert.deepEqual(await unargued.manager.write(unargued.inputs), failed(unargued, 'unit_write_failed'));
  assert.deepEqual(unargued.calls, []);
  const denied = windows(t, { reg: () => 1 });
  const result = await denied.manager.write(denied.inputs);
  assert.deepEqual(result, failed(denied, 'registry_write_failed', denied.calls[0], 1));
  const rootless = windows(t, { env: {} });
  assert.deepEqual(await rootless.manager.write(rootless.inputs), failed(rootless, 'registry_write_failed'));
  assert.deepEqual(rootless.calls, []);
  const folded = windows(t, { env: { SYSTEMROOT: 'C:\\Windows' } });
  assert.deepEqual(await folded.manager.write(folded.inputs), { ok: true });
  assert.equal(folded.calls[0][0], REG);
});

for (const root of ['Windows', '\\Windows', 'C:Windows']) {
  test(`windows write and stop run nothing when SystemRoot is not absolute: ${root}`, async t => {
    const w = windows(t, { env: { SystemRoot: root } });
    assert.deepEqual(await w.manager.write(w.inputs), failed(w, 'registry_write_failed'));
    assert.deepEqual(await w.manager.stop(), failed(w, 'registry_remove_failed'));
    assert.deepEqual(w.calls, []);
  });
}

test('windows start spawns the launcher from the user home once', async t => {
  const w = windows(t);
  await w.manager.write(w.inputs);
  const config = w.serviceJson();
  assert.deepEqual(await w.manager.start(), { ok: true });
  assert.deepEqual(await w.manager.start(), { ok: true });
  assert.equal(w.spawns.length, 1);
  const [{ file, args, options }] = w.spawns;
  assert.equal(file, config.launcher);
  assert.deepEqual(args, [], 'the same command as the Run value, so the login path is what runs');
  assert.equal(options.cwd, w.userHome);
  assert.equal(options.windowsHide, true);
  assert.equal(options.detached, true);
  assert.deepEqual(options.env, { SystemRoot: 'C:\\Windows' });
});

test('windows start waits for an emptied Job name before spawning', async t => {
  const w = windows(t);
  await w.manager.write(w.inputs);
  w.jobs.set(w.serviceJson().jobName, { pids: [], releaseIn: 2 });
  assert.deepEqual(await w.manager.start(), { ok: true });
  assert.equal(w.spawns.length, 1);
  assert.equal(w.elapsed(), 400);
});

for (const [launch, reason, exitCode] of [
  [42, 'command_failed', 42], [0xA4C0, 'job_name_conflict', 0xA4C0], ['silent', 'command_failed', null],
]) {
  test(`windows start reports a launcher that never fills the Job: ${launch}`, async t => {
    const w = windows(t, { launch });
    await w.manager.write(w.inputs);
    const result = await w.manager.start();
    const [{ file, args }] = w.spawns;
    assert.deepEqual(result, failed(w, reason, [file, ...args], exitCode));
    if (launch === 'silent') assert.equal(w.elapsed(), 5000);
  });
}

test('windows start and restart report an unreadable Job or service file', async t => {
  for (const [openError, reason] of [['EACCES', 'access_denied'], ['EIO', 'command_failed']]) {
    const w = windows(t, { openError });
    assert.equal((await w.manager.start()).reason, 'command_failed', 'no service.json yet');
    await w.manager.write(w.inputs);
    assert.deepEqual(await w.manager.start(), failed(w, reason));
    assert.deepEqual(await w.manager.restart(), failed(w, reason));
    assert.equal(w.spawns.length, 0);
  }
});

// Makes one Job call fail as it does on a server started from an administrator terminal.
function failJob(w, step, code) {
  const error = () => { throw Object.assign(new Error(step), { code }); };
  const { jobOpen, jobTerminate } = w.native;
  if (step === 'open') w.native.jobOpen = error;
  if (step === 'terminate') w.native.jobTerminate = error;
  // The name is still there, and asking for it again is what fails.
  if (step === 'wait') {
    w.native.jobTerminate = job => {
      jobTerminate(job);
      w.native.jobOpen = error;
    };
  }
  return () => Object.assign(w.native, { jobOpen, jobTerminate });
}

for (const step of ['open', 'terminate', 'wait']) {
  for (const [name, damage] of [['intact', () => {}], ...SERVICE_DAMAGE]) {
    test(`windows stop deletes the Run value and reports access_denied: ${step}, service.json ${name}`, async t => {
      const w = windows(t, { lingering: 3 });
      await w.manager.write(w.inputs);
      await w.manager.start();
      damage(w);
      const files = readdirSync(w.serviceDir).sort();
      const restore = failJob(w, step, 'EACCES');
      w.calls.length = 0;
      assert.deepEqual(await w.manager.stop(), failed(w, 'access_denied'));
      assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
      assert.deepEqual(readdirSync(w.serviceDir).sort(), files);
      restore();
      w.jobs.clear();
      assert.deepEqual(await w.manager.stop(), { ok: true });
    });
  }

  test(`windows stop leaves the Run value on another Job error: ${step}`, async t => {
    const w = windows(t, { lingering: 3 });
    await w.manager.write(w.inputs);
    await w.manager.start();
    failJob(w, step, 'EIO');
    w.calls.length = 0;
    assert.deepEqual(await w.manager.stop(), failed(w, 'command_failed'));
    assert.deepEqual(w.calls, []);
  });
}

test('windows stop reports the registry failure before access_denied', async t => {
  const w = windows(t, { reg: args => args[0] === 'delete' ? 1 : 0 });
  await w.manager.write(w.inputs);
  await w.manager.start();
  failJob(w, 'open', 'EACCES');
  assert.deepEqual(await w.manager.stop(), failed(w, 'registry_remove_failed',
    [REG, 'delete', RUN_KEY, '/v', 'ARC MCP', '/f'], 1));
});

test('windows restart terminates, waits for the name, starts and removes unused launchers', async t => {
  const w = windows(t, { lingering: 3 });
  await w.manager.write(w.inputs);
  await w.manager.start();
  writeFileSync(w.launcherSource, 'launcher-v2');
  assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
  const kept = ['notes.txt', 'arc-launcher-0123456789AB.exe', 'arc-launcher-0123456789ab.exe.bak', 'arc-launcher-012345.exe'];
  for (const name of kept) writeFileSync(path.join(w.serviceDir, name), name);
  w.events.length = 0;
  assert.deepEqual(await w.manager.restart(), { ok: true });
  assert.deepEqual(w.events, ['terminate', 'spawn']);
  assert.equal(w.elapsed(), 600);
  assert.deepEqual(readdirSync(w.serviceDir).sort(),
    [...kept, w.launcherName('launcher-v2'), 'launcher.args', 'service.json'].sort());
  // A second restart in the same process works because every handle was closed.
  assert.deepEqual(await w.manager.restart(), { ok: true });
});

test('windows restart reports unload_timeout while the Job name stays', async t => {
  const w = windows(t, { lingering: Infinity });
  await w.manager.write(w.inputs);
  await w.manager.start();
  const result = await w.manager.restart();
  assert.equal(result.reason, 'unload_timeout');
  assert.equal(w.spawns.length, 1);
  assert.equal(w.elapsed(), 5000);
});

test('windows restart warns about a launcher it cannot delete', async t => {
  const w = windows(t);
  await w.manager.write(w.inputs);
  const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
  // rmSync without recursive cannot remove a folder, like a launcher that is still running.
  mkdirSync(stuck);
  assert.deepEqual(await w.manager.restart(), { ok: true, warnings: [stuck] });
});

test('windows stop terminates the Job and deletes an existing Run value', async t => {
  let present = 0;
  const w = windows(t, { reg: args => args[0] === 'query' ? present : 0 });
  await w.manager.write(w.inputs);
  await w.manager.start();
  w.calls.length = 0;
  w.events.length = 0;
  assert.deepEqual(await w.manager.stop(), { ok: true });
  assert.deepEqual(w.events, ['terminate']);
  assert.deepEqual(w.calls, [
    [REG, 'query', RUN_KEY, '/v', 'ARC MCP'], [REG, 'delete', RUN_KEY, '/v', 'ARC MCP', '/f'],
  ]);
  present = 1;
  w.calls.length = 0;
  assert.deepEqual(await w.manager.stop(), { ok: true });
  assert.deepEqual(w.calls, [[REG, 'query', RUN_KEY, '/v', 'ARC MCP']]);
});

for (const [lingering, waited, released] of [[3, 600, true], [Infinity, 5000, false]]) {
  test(`windows stop waits for the Job name before deleting the Run value: ${lingering}`, async t => {
    let waitedAtQuery;
    const w = windows(t, { lingering, reg: args => {
      if (args[0] === 'query') waitedAtQuery = w.elapsed();
      return 0;
    } });
    await w.manager.write(w.inputs);
    await w.manager.start();
    w.calls.length = 0;
    assert.deepEqual(await w.manager.stop(), released ? { ok: true } : failed(w, 'unload_timeout'));
    assert.equal(waitedAtQuery, waited);
    assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
    if (released) return;
    // Both files stay, so the same stop can be tried again.
    assert.equal(existsSync(w.serviceFile), true);
    assert.equal(existsSync(w.argsFile), true);
    w.jobs.clear();
    assert.deepEqual(await w.manager.stop(), { ok: true });
  });
}

test('windows stop reports registry failures', async t => {
  const w = windows(t, { reg: args => args[0] === 'delete' ? 1 : 0 });
  assert.deepEqual(await w.manager.stop(), failed(w, 'registry_remove_failed',
    [REG, 'delete', RUN_KEY, '/v', 'ARC MCP', '/f'], 1));
  const rootless = windows(t, { env: {} });
  assert.deepEqual(await rootless.manager.stop(), failed(rootless, 'registry_remove_failed'));
  assert.deepEqual(rootless.calls, []);
});

test('windows stop without a readable service.json fails while a launcher cannot be deleted', async t => {
  for (const code of [0, 1]) {
    const w = windows(t, { reg: args => args[0] === 'query' ? code : 0 });
    await w.manager.write(w.inputs);
    writeFileSync(w.serviceFile, '{broken');
    // Stands in for the locked exe of a running launcher.
    const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
    mkdirSync(stuck);
    w.calls.length = 0;
    assert.deepEqual(await w.manager.stop(), failed(w, 'command_failed'), `query ${code}`);
    assert.equal(w.elapsed(), 5000);
    assert.deepEqual(w.calls.map(call => call[1]), code === 0 ? ['query', 'delete'] : ['query']);
  }
});

test('windows stop without a readable service.json succeeds once the launchers are deleted', async t => {
  const w = windows(t);
  await w.manager.write(w.inputs);
  writeFileSync(w.serviceFile, '{broken');
  assert.deepEqual(await w.manager.stop(), { ok: true });
  assert.deepEqual(readdirSync(w.serviceDir).filter(name => name.endsWith('.exe')), []);
});

test('windows stop without a readable service.json reports the registry failure first', async t => {
  const w = windows(t, { reg: args => args[0] === 'delete' ? 1 : 0 });
  mkdirSync(path.join(w.serviceDir, 'arc-launcher-000000000000.exe'), { recursive: true });
  assert.deepEqual(await w.manager.stop(), failed(w, 'registry_remove_failed',
    [REG, 'delete', RUN_KEY, '/v', 'ARC MCP', '/f'], 1));
  assert.equal(w.elapsed(), 0);
});

for (const [name, damage] of SERVICE_DAMAGE) {
  test(`windows stop ends the server named by launcher.args: service.json ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    await w.manager.start();
    damage(w);
    w.events.length = w.calls.length = 0;
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual(w.events, ['terminate']);
    assert.equal(w.jobs.size, 0);
    assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
    assert.deepEqual(readdirSync(w.serviceDir).filter(file => file.endsWith('.exe')), []);
    assert.deepEqual(await w.manager.stop(), { ok: true });
  });

  test(`windows write keeps the Job name in launcher.args: service.json ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    await w.manager.start();
    damage(w);
    assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
    assert.equal(w.serviceJson().jobName, jobName);
    assert.deepEqual(await w.manager.restart(), { ok: true });
    assert.deepEqual(w.events, ['spawn', 'terminate', 'spawn']);
  });

  test(`windows write and stop rely on the launchers when both files are unusable: ${name}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    damage(w);
    writeFileSync(w.argsFile, 'broken');
    // Stands in for the locked exe of a running launcher.
    const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
    mkdirSync(stuck);
    w.calls.length = w.opened.length = 0;
    assert.deepEqual(await w.manager.write(w.inputs), failed(w, 'command_failed'));
    assert.equal(w.elapsed(), 5000);
    assert.deepEqual(w.calls, []);
    assert.equal(existsSync(path.join(w.serviceDir, w.launcherName('launcher-v1'))), false);
    assert.equal(existsSync(w.serviceFile), name === 'corrupt');
    assert.equal(readFileSync(w.argsFile, 'utf8'), 'broken');
    assert.deepEqual(await w.manager.stop(), failed(w, 'command_failed'));
    assert.deepEqual(w.calls.map(call => call[1]), ['query', 'delete']);
    assert.deepEqual(w.opened, []);
    rmSync(stuck, { recursive: true });
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual(await w.manager.write(w.inputs), { ok: true });
    assert.match(w.serviceJson().jobName, /^Local\\arc-job-mcp-[0-9a-f]{16}$/);
    assert.notEqual(w.serviceJson().jobName, jobName);
  });
}

test('windows stop reports the registry failure, then unload_timeout, then a remaining launcher', async t => {
  for (const [deleteCode, reason] of [[1, 'registry_remove_failed'], [0, 'unload_timeout']]) {
    const w = windows(t, { lingering: Infinity, reg: args => args[0] === 'delete' ? deleteCode : 0 });
    await w.manager.write(w.inputs);
    await w.manager.start();
    writeFileSync(w.serviceFile, '{broken');
    mkdirSync(path.join(w.serviceDir, 'arc-launcher-000000000000.exe'));
    assert.equal((await w.manager.stop()).reason, reason);
    assert.equal(w.elapsed(), 5000, 'the launchers are not probed after an earlier failure');
    assert.equal(existsSync(path.join(w.serviceDir, w.launcherName('launcher-v1'))), true);
  }
});

const utf16 = edit => (text, w) => Buffer.from(edit(text, w), 'utf16le');
// Lengthens nodePath until the whole text has this many UTF-16 units.
const resized = length => utf16((text, w) => text.replace(`"${w.inputs.nodePath}"`,
  () => `"${w.inputs.nodePath}${'a'.repeat(length - text.length)}"`));

for (const [name, bytes, used = false] of [
  ['unchanged', utf16(text => text), true],
  ['65,532 bytes', resized(32766), true],
  ['65,534 bytes', resized(32767)],
  ['empty', () => Buffer.alloc(0)],
  ['an odd length', text => Buffer.concat([Buffer.from(text, 'utf16le'), Buffer.alloc(1)])],
  ['UTF-8', text => Buffer.from(text)],
  ['a BOM', utf16(text => '\uFEFF' + text)],
  ['a trailing line break', utf16(text => text + '\r\n')],
  ['an extra argument', utf16(text => text + ' "x"')],
  ['no --no-window', utf16(text => text.replace(' --no-window', ''))],
  ['another Job prefix', utf16(text => text.replace('arc-job-mcp-', 'other-job-'))],
  ['an uppercase Job name', utf16(text => text.replace(/mcp-[0-9a-f]{16}/, 'mcp-' + 'A'.repeat(16)))],
  ['a relative nodePath', utf16((text, w) => text.replace(w.inputs.nodePath, 'node'))],
  ['a relative supervisor', utf16((text, w) =>
    text.replace(path.join(path.dirname(w.inputs.entry), 'supervisor.mjs'), 'supervisor.mjs'))],
  ['another service file', utf16((text, w) => text.replace(w.serviceFile, w.serviceFile + '.old'))],
]) {
  test(`windows launcher.args with ${name} is ${used ? 'used' : 'ignored'}`, async t => {
    const w = windows(t);
    await w.manager.write(w.inputs);
    const { jobName } = w.serviceJson();
    rmSync(w.serviceFile);
    writeFileSync(w.argsFile, bytes(readFileSync(w.argsFile, 'utf16le'), w));
    w.opened.length = 0;
    assert.deepEqual(await w.manager.stop(), { ok: true });
    assert.deepEqual([...new Set(w.opened)], used ? [jobName] : []);
  });
}

test('windows launcher.args that is a link or a folder is ignored', async t => {
  for (const kind of ['link', 'folder']) {
    const w = windows(t);
    await w.manager.write(w.inputs);
    rmSync(w.serviceFile);
    const real = w.argsFile + '.real';
    renameSync(w.argsFile, real);
    if (kind === 'folder') mkdirSync(w.argsFile);
    else {
      try {
        symlinkSync(real, w.argsFile, 'file');
      } catch (error) {
        // A file link on Windows needs a privilege that not every account has.
        if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
        continue;
      }
    }
    w.opened.length = 0;
    assert.deepEqual(await w.manager.stop(), { ok: true }, kind);
    assert.deepEqual(w.opened, [], kind);
  }
});

test('windows remove deletes only service.json and hashed launchers', async t => {
  const w = windows(t);
  assert.deepEqual(await w.manager.remove(), { ok: true });
  await w.manager.write(w.inputs);
  writeFileSync(path.join(w.serviceDir, 'arc-launcher-0123456789ab.exe'), 'old');
  writeFileSync(path.join(w.serviceDir, 'notes.txt'), 'keep');
  w.calls.length = 0;
  assert.deepEqual(await w.manager.remove(), { ok: true });
  assert.deepEqual(readdirSync(w.serviceDir), ['notes.txt']);
  assert.deepEqual(w.calls, []);
});

test('windows remove retries a locked launcher and keeps service.json when it stays', async t => {
  const w = windows(t);
  await w.manager.write(w.inputs);
  const stuck = path.join(w.serviceDir, 'arc-launcher-000000000000.exe');
  mkdirSync(stuck);
  assert.deepEqual(await w.manager.remove(), failed(w, 'unit_remove_failed'));
  assert.equal(w.elapsed(), 5000);
  assert.equal(existsSync(w.serviceFile), true);
  rmSync(stuck, { recursive: true });
  assert.deepEqual(await w.manager.remove(), { ok: true });
});

const REAL_WINDOWS = {
  skip: process.platform !== 'win32' && 'requires reg.exe, Job objects and the win32 arc-launcher.exe', timeout: 180000,
};

test('win32 service round-trips the Run value, restarts twice, replaces a running launcher and recovers from damaged service files', REAL_WINDOWS, async t => {
  const base = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'arc-mcp-win-')));
  const userHome = path.join(base, "u 한글 %TEMP% 'q'");
  const serverLib = path.join(userHome, '.arc', 'mcp', 'server', 'lib', 'mcp');
  mkdirSync(serverLib, { recursive: true });
  copyFileSync(supervisorFile, path.join(serverLib, 'supervisor.mjs'));
  const marker = path.join(base, 'server.txt');
  writeFileSync(path.join(serverLib, 'server.mjs'), `import fs from 'node:fs';
fs.appendFileSync(${JSON.stringify(marker)}, process.pid + '\\n');
console.log('server ready');
setInterval(() => {}, 1000);
`);
  const env = { ...WINDOWS_BASE_ENV, USERPROFILE: userHome };
  const runKey = `HKCU\\Software\\ARC-Test-${randomBytes(8).toString('hex')}`;
  const reg = path.win32.join(env.SystemRoot, 'System32', 'reg.exe');
  const execute = promisify(execFile);
  const run = async (file, args, options) => {
    try {
      await execute(file, args, options);
      return { code: 0 };
    } catch (error) {
      if (typeof error.code !== 'number') throw error;
      return { code: error.code };
    }
  };
  let launcherSource = resolveNativeExecutable('arc-launcher');
  const native = {
    jobOpen, jobProcessIds, jobTerminate, jobClose: job => loadNative().jobClose(job),
    resolveNativeExecutable: () => launcherSource,
  };
  const manager = createServiceManager({ platform: 'win32', userHome, env, run, runKey, native });
  t.after(async () => {
    await manager.stop();
    await manager.remove();
    spawnSync(reg, ['delete', runKey, '/f']);
    await delay(500);
    await removeTree(base);
  });
  const started = async count => {
    const deadline = Date.now() + 30000;
    while (!existsSync(marker) || readFileSync(marker, 'utf8').split('\n').length - 1 < count) {
      assert.ok(Date.now() < deadline, 'the server did not start');
      await delay(100);
    }
  };
  const logFile = path.join(userHome, '.arc', 'mcp', 'logs', 'server.log');
  assert.deepEqual(await manager.write({ nodePath: process.execPath }), { ok: true });
  const serviceFile = path.join(userHome, '.arc', 'mcp', 'service', 'service.json');
  const config = JSON.parse(readFileSync(serviceFile, 'utf8'));
  // reg query prints in the console code page; an export is UTF-16 and keeps every character.
  const exported = path.join(base, 'run.reg');
  assert.equal(spawnSync(reg, ['export', runKey, exported, '/y']).status, 0);
  const line = readFileSync(exported, 'utf16le').split(/\r?\n/).find(text => text.startsWith('"ARC MCP"="'));
  assert.equal(line.slice('"ARC MCP"="'.length, -1).replace(/\\(["\\])/g, '$1'),
    mcpService.renderRunCommand(config));
  assert.deepEqual(await manager.start(), { ok: true });
  await started(1);
  assert.deepEqual(await manager.restart(), { ok: true });
  await started(2);
  assert.deepEqual(await manager.restart(), { ok: true });
  await started(3);
  assert.match(readFileSync(logFile, 'utf8'), /server ready/);
  const next = path.join(base, 'arc-launcher.exe');
  copyFileSync(launcherSource, next);
  appendFileSync(next, 'next');
  launcherSource = next;
  assert.deepEqual(await manager.write({ nodePath: process.execPath }), { ok: true });
  assert.equal(existsSync(config.launcher), true);
  assert.deepEqual(await manager.restart(), { ok: true });
  await started(4);
  assert.equal(existsSync(config.launcher), false);
  // With neither file usable the running launcher, which cannot be deleted, shows the server is up.
  const argsFile = path.join(path.dirname(serviceFile), 'launcher.args');
  const recorded = readFileSync(serviceFile);
  const recordedArgs = readFileSync(argsFile);
  const { launcher: running, jobName } = JSON.parse(recorded);
  const runValue = () => spawnSync(reg, ['query', runKey, '/v', 'ARC MCP']).status;
  const jobNameNow = () => JSON.parse(readFileSync(serviceFile, 'utf8')).jobName;
  try {
    writeFileSync(serviceFile, '{broken');
    writeFileSync(argsFile, 'broken');
    const unknown = { ok: false, reason: 'command_failed', command: [], exitCode: null, path: serviceFile };
    assert.deepEqual(await manager.stop(), unknown);
    assert.deepEqual(await manager.write({ nodePath: process.execPath }), unknown);
    assert.equal(existsSync(running), true);
    assert.notEqual(runValue(), 0);
    assert.equal(readFileSync(serviceFile, 'utf8'), '{broken');
  } finally {
    // The cleanup needs the Job name to end the server.
    writeFileSync(serviceFile, recorded);
    writeFileSync(argsFile, recordedArgs);
  }
  writeFileSync(serviceFile, '{broken');
  assert.deepEqual(await manager.write({ nodePath: process.execPath }), { ok: true });
  assert.equal(jobNameNow(), jobName);
  assert.deepEqual(await manager.restart(), { ok: true });
  await started(5);
  rmSync(serviceFile);
  assert.deepEqual(await manager.stop(), { ok: true });
  assert.throws(() => jobOpen(jobName), { code: 'ENOENT' });
  assert.equal(existsSync(running), false);
  assert.notEqual(runValue(), 0);
  writeFileSync(serviceFile, '{broken');
  writeFileSync(argsFile, 'broken');
  assert.deepEqual(await manager.stop(), { ok: true });
  assert.deepEqual(await manager.write({ nodePath: process.execPath }), { ok: true });
  assert.notEqual(jobNameNow(), jobName);
  assert.deepEqual(await manager.remove(), { ok: true });
});
