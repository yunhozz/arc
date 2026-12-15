import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  choosePort, createServiceManager, renderLaunchAgent, renderSystemdUnit, serviceLayout,
  waitForHealth,
} from '../../lib/installer/mcp-service.mjs';

function tempHome(t) {
  const userHome = mkdtempSync(path.join(tmpdir(), 'arc-mcp-service-'));
  t.after(() => rmSync(userHome, { recursive: true, force: true }));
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

test('systemd render', t => {
  const { nodePath, entry } = unitInputs(tempHome(t));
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
    { kind: 'systemd', unitPath: '/x/systemd/user/arc-mcp.service' });
  assert.equal(serviceLayout({ platform: 'linux', userHome, env: { XDG_CONFIG_HOME: '' } }).unitPath,
    `${userHome}/.config/systemd/user/arc-mcp.service`);
});

test('launchd starts an unloaded agent by enabling it before bootstrap', async t => {
  const { userHome, manager, calls } = service(t, 'darwin', args => args[0] === 'print' ? notLoaded : 0);
  assert.deepEqual(await manager.start(), { ok: true });
  assert.deepEqual(calls, [
    ['launchctl', 'enable', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'print', 'gui/123/dev.arc.mcp'],
    ['launchctl', 'bootstrap', 'gui/123', `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`],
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
      ['launchctl', 'bootstrap', 'gui/123', `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`],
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
      path: `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`,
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
    path: `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`,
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
    exitCode: 0, path: `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`,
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
    path: `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`,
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
    path: `${userHome}/Library/LaunchAgents/dev.arc.mcp.plist`,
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
      path: `${userHome}/.config/systemd/user/arc-mcp.service`,
    });
    assert.deepEqual(calls, [command]);
  }
});

test('command failure reports command, exit code, path', async t => {
  const { userHome, manager, calls } = service(t, 'linux', args => args[1] === 'daemon-reload' ? 7 : 0);
  const command = ['systemctl', '--user', 'daemon-reload'];
  assert.deepEqual(await manager.start(), {
    ok: false, reason: 'command_failed', command, exitCode: 7,
    path: `${userHome}/.config/systemd/user/arc-mcp.service`,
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
