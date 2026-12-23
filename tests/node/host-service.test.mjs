import assert from 'node:assert/strict';
import childProcess, {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os, {tmpdir} from 'node:os';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
import {CANCEL_GRACE_MS} from '../../lib/runtime/role-dispatch-policy.mjs';
import {TOOL_ACCESS_SERVICES, toolAccessPreflight} from '../../lib/runtime/tool-access.mjs';
import {SYSTEM_PATH} from './fixtures/system-path.mjs';

const moduleUrl = new URL('../../lib/runtime/host-service.mjs', import.meta.url);
async function hostService() {
  return import(moduleUrl).catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== moduleUrl.href) throw error;
    assert.fail('host-service module is missing');
  });
}

const cdp = 'browser-cdp';
const playwright = 'browser-playwright-chromium';
const hold = 'permission_scope_unverified';
const unavailableService = (id, problem) => ({reason: hold, unavailable: [{mechanism: 'service.' + id, problem}]});
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sandbox = '/usr/bin/sandbox-exec';
const port = 41999;
const endpoint = {port, url: 'http://127.0.0.1:41999'};
const startupFailure = {reasonCode: 'execution_failed'};
const macStartSkip = process.platform === 'win32'
  ? 'macOS-only: startHostService uses the fixed /private/tmp host directory and sandbox-exec; cdp and playwright are held on win32 (D13), so it is never reached'
  : process.platform === 'linux' && 'macOS-only: startHostService needs the fixed /private/tmp host directory and sandbox-exec, and the spawn path asserted here is the darwin one';

test('HOST_SERVICES keys equal TOOL_ACCESS_SERVICES', async () => {
  const {HOST_SERVICES} = await hostService();
  assert.deepEqual(Object.keys(HOST_SERVICES).sort(), [...TOOL_ACCESS_SERVICES].sort());
});

test('preflight holds when Chrome, sandbox-exec or global playwright is missing', async t => {
  const {hostServicePreflight, resolveGlobalPlaywright, PLAYWRIGHT_MEASURED_VERSION} = await hostService();
  for (const missing of [chrome, sandbox]) {
    const io = {platform: 'darwin', access: async filename => {
      if (filename === missing) throw Object.assign(Error('missing executable'), {code: 'ENOENT'});
    }};
    assert.deepEqual(await hostServicePreflight({services: [cdp], io}),
      unavailableService(cdp, missing === chrome ? 'browser_missing' : 'sandbox_exec_missing'), missing);
    assert.equal(await hostServicePreflight({services: [cdp], io: {platform: 'darwin', access: async () => {}}}), null);
  }

  const root = await scratchDir(t);
  const run = (command, args, options) => {
    assert.equal(command, 'npm');
    assert.deepEqual(args, ['root', '-g']);
    assert.equal(options.timeout, 10000);
    return {status: 0, stdout: root + '\n', stderr: ''};
  };
  const io = {platform: 'darwin', access: async () => {}, resolveGlobalPlaywright: () => resolveGlobalPlaywright({run})};
  const request = {services: [playwright], userHome: root, io};
  assert.deepEqual(await hostServicePreflight(request), unavailableService(playwright, 'playwright_missing'));
  for (const name of ['playwright-core', 'playwright']) {
    await fs.mkdir(path.join(root, name));
    await fs.writeFile(path.join(root, name, 'package.json'), JSON.stringify({name, version: PLAYWRIGHT_MEASURED_VERSION}));
    assert.deepEqual(resolveGlobalPlaywright({run}), {root, name, version: '1.65.2'});
    assert.equal(await hostServicePreflight(request), null);
  }
});

test('D13: win32 holds cdp and playwright explicitly even when every macOS path looks available', async () => {
  const {hostServicePreflight} = await hostService();
  const {WINDOWS_CDP_UNAVAILABLE_MESSAGE} = await hostService();
  let accessed = 0;
  const io = {platform: 'win32', access: async () => { accessed += 1; }, resolveGlobalPlaywright: () => ({root: '/r', name: 'playwright', version: '1.65.2'})};
  assert.equal(WINDOWS_CDP_UNAVAILABLE_MESSAGE, 'Chrome connection is not available on Windows yet: no isolation equivalent to macOS was verified (home-read blocking).');
  assert.deepEqual(await hostServicePreflight({services: [cdp], userHome: '/home', io}), {reason: hold, unavailable: [
    {mechanism: 'service.' + cdp, problem: 'isolation_unavailable', message: WINDOWS_CDP_UNAVAILABLE_MESSAGE},
  ]});
  assert.equal(accessed, 0, 'D13: win32 cdp is held before any browser lookup');
  assert.deepEqual(await hostServicePreflight({services: [playwright], userHome: '/home', io}), unavailableService(playwright, 'sandbox_exec_missing'));
  assert.equal((await hostServicePreflight({services: [cdp, playwright], userHome: '/home', io})).reason, hold);
});

const otherBrowsers = ['firefox', 'webkit'];

test('playwrightVersionMatches requires a complete numeric version', async () => {
  const {playwrightVersionMatches} = await hostService();
  for (const version of ['1.65.2-beta', '1.65.2garbage', '1.65']) {
    assert.equal(playwrightVersionMatches(version), false, version);
  }
  assert.equal(playwrightVersionMatches('1.65.3'), true);
});

test('chromium preflight finds global Playwright on the command PATH', async t => {
  const root = await scratchDir(t);
  await fs.mkdir(path.join(root, 'playwright'));
  await fs.writeFile(path.join(root, 'playwright', 'package.json'), '{"version":"1.65.2"}');
  const minimalPath = process.platform === 'win32' ? SYSTEM_PATH : '/usr/bin:/bin:/usr/sbin:/sbin';
  const previousPath = process.env.PATH;
  process.env.PATH = minimalPath;
  t.after(() => {
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
  });
  const env = {PATH: path.join(root, 'bin')};
  const run = t.mock.method(childProcess, 'spawnSync', (_file, _args, options) =>
    (options.env ?? process.env).PATH === env.PATH ? {status: 0, stdout: root + '\n'} : {status: 1});
  const result = await toolAccessPreflight({route: 'native', grants: {services: [playwright]},
    userHome: root, env, io: {platform: 'darwin', access: async () => {}}});
  assert.equal(result, null);
  assert.deepEqual(run.mock.calls[0].arguments.slice(0, 2), ['npm', ['root', '-g']]);
  assert.equal(process.env.PATH, minimalPath);
});

test('chromium preflight holds unless sandbox-exec, global playwright, matching version and bundle executable are present', async () => {
  const {hostServicePreflight, PLAYWRIGHT_CHROMIUM_EXECUTABLE} = await hostService();
  const home = '/test/home';
  const requestedPaths = [];
  const check = ({version = '1.65.3', missing, userHome = home, browser = 'chromium'} = {}) =>
    hostServicePreflight({
      services: ['browser-playwright-' + browser],
      userHome,
      io: {
        platform: 'darwin',
        resolveGlobalPlaywright: () => version === null ? null : {version},
        access: async (filename, mode) => {
          assert.equal(mode, fs.constants.X_OK);
          requestedPaths.push(filename);
          if (filename === missing) throw Object.assign(Error('missing executable'), {code: 'ENOENT'});
        },
      },
    });
  assert.deepEqual(await check({version: null}), unavailableService(playwright, 'playwright_missing'));
  assert.deepEqual(await check({version: '9.9.0'}), unavailableService(playwright, 'playwright_version_mismatch'));
  assert.deepEqual(await check({version: 'x'}), unavailableService(playwright, 'playwright_version_mismatch'));
  assert.equal(await check(), null);
  const executable = path.join(home, 'Library/Caches/ms-playwright', PLAYWRIGHT_CHROMIUM_EXECUTABLE);
  assert.ok(requestedPaths.includes(executable));
  assert.deepEqual(await check({missing: executable}), unavailableService(playwright, 'browser_missing'));
  assert.deepEqual(await check({missing: sandbox}), unavailableService(playwright, 'sandbox_exec_missing'));
  assert.deepEqual(await check({userHome: null}), unavailableService(playwright, 'user_home_unverified'));
  assert.deepEqual(await check({userHome: 'relative/home'}), unavailableService(playwright, 'user_home_unverified'));
  for (const browser of otherBrowsers) {
    assert.deepEqual(await check({browser}), unavailableService('browser-playwright-' + browser, 'service_unmeasured'));
  }
});

test('preflight reports one closed problem per unavailable service', async () => {
  const {hostServicePreflight, PLAYWRIGHT_CHROMIUM_EXECUTABLE} = await hostService();
  const home = '/test/home';
  const executable = path.join(home, 'Library/Caches/ms-playwright', PLAYWRIGHT_CHROMIUM_EXECUTABLE);
  for (const [id, problem, options = {}] of [
    [playwright, 'playwright_missing', {version: null, missing: sandbox}],
    [playwright, 'playwright_version_mismatch', {version: '1.66.0', missing: sandbox}],
    [playwright, 'sandbox_exec_missing', {missing: sandbox, userHome: 'relative'}],
    [playwright, 'user_home_unverified', {userHome: 'relative'}],
    [playwright, 'browser_missing', {missing: executable}],
    [cdp, 'browser_missing', {missing: chrome}],
    [cdp, 'sandbox_exec_missing', {missing: sandbox}],
    ['browser-playwright-firefox', 'service_unmeasured', {version: null}],
    ['browser-playwright-webkit', 'service_unmeasured', {version: null}],
    ['unknown', 'service_unmeasured'],
    [null, null],
  ]) {
    const {version = '1.65.2', missing, userHome = home} = options;
    const result = await hostServicePreflight({
      services: id === null ? [cdp, playwright] : [id],
      userHome,
      io: {
        platform: 'darwin',
        resolveGlobalPlaywright: () => version === null ? null : {version},
        access: async filename => {
          if (filename === missing) throw Object.assign(Error('missing executable'), {code: 'ENOENT'});
        },
      },
    });
    assert.deepEqual(result, id === null ? null : unavailableService(id, problem));
    for (const value of [userHome, '/', '1.6']) assert.equal(JSON.stringify(result).includes(value), false);
  }

  const result = await hostServicePreflight({
    services: [playwright, cdp],
    userHome: home,
    io: {
      platform: 'darwin',
      resolveGlobalPlaywright: () => null,
      access: async () => { throw Object.assign(Error('missing executable'), {code: 'ENOENT'}); },
    },
  });
  assert.deepEqual(result, {
    reason: hold,
    unavailable: [
      {mechanism: 'service.browser-playwright-chromium', problem: 'playwright_missing'},
      {mechanism: 'service.browser-cdp', problem: 'browser_missing'},
    ],
  });
  for (const value of [home, '/', '1.6']) assert.equal(JSON.stringify(result).includes(value), false);
});

async function scratchDir(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(tmpdir(), 'arc-t1-playwright-')));
  t.after(() => fs.rm(dir, {recursive: true, force: true}));
  return dir;
}

async function cdpFixture(t, {source, removeFails = false} = {}) {
  const {hostDirFor, startHostService} = await hostService();
  const dispatchId = randomUUID();
  const hostDir = '/private/tmp/arc-host-' + dispatchId.slice(0, 8);
  assert.equal(hostDirFor(dispatchId), hostDir);
  await fs.mkdir(hostDir, {mode: 0o700});
  t.after(() => fs.rmdir(hostDir));
  const home = await fs.mkdtemp(path.join(tmpdir(), 'arc-t5-home-'));
  const dir = path.join(hostDir, cdp);
  const dataDir = path.join(dir, 'udd');
  const signals = [];
  let child;
  const io = {
    platform: 'darwin',
    spawn(executable, args, options) {
      assert.equal(executable, sandbox);
      assert.equal(options.cwd, hostDir);
      assert.equal(options.detached, true);
      assert.deepEqual(args, ['-f', path.join(dir, 'chrome.sb'), chrome,
        '--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
        '--user-data-dir=' + dataDir, '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', '--use-mock-keychain', '--no-sandbox', '--disable-gpu',
        '--proxy-server=127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost', 'about:blank']);
      const script = source ?? `require('node:fs').writeFileSync(process.argv[1], '${port}\\n/devtools/browser/test\\n'); setInterval(() => {}, 1000);`;
      child = spawn(process.execPath, ['-e', script, path.join(dataDir, 'DevToolsActivePort')], options);
      return child;
    },
    kill(pid, signal) {
      assert.ok(pid < 0);
      signals.push(signal);
      return process.kill(pid, signal);
    },
    sleep: ms => new Promise(resolve => setTimeout(resolve, Math.min(ms, 30))),
    async removeDir(filename) {
      assert.equal(filename, dir);
      await fs.rm(filename, {recursive: true});
      if (removeFails) throw Object.assign(Error('fixture removal failure'), {code: 'EACCES'});
    },
  };
  const start = (timeoutMs = 2000) => startHostService({id: cdp, dispatchId, userHome: home, timeoutMs, io});
  return {start, dir, dataDir, home, signals, get child() { return child; }};
}

test('cdp start reads DevToolsActivePort and returns endpoint', {skip: macStartSkip}, async t => {
  const {start, dir, dataDir, home} = await cdpFixture(t);
  const record = await start();
  try {
    assert.deepEqual({id: record.id, started: record.started, endpoint: record.endpoint}, {id: cdp, started: true, endpoint});
    if (process.platform !== 'win32') assert.equal((await fs.stat(dir)).mode & 0o777, 0o700);
    assert.equal(await fs.readFile(path.join(dir, 'chrome.sb'), 'utf8'),
      '(version 1)\n(allow default)\n' +
      `(deny file-read* file-write* (subpath "${await fs.realpath(home)}"))\n` +
      '(deny process-exec (regex #"GoogleUpdater"))\n' +
      `(allow file-read* file-write* (subpath "${await fs.realpath(dataDir)}"))\n` +
      '(deny network-outbound)\n' +
      '(allow network-outbound (remote ip "localhost:*"))\n');
  } finally {
    assert.equal(await record.stop(), 'ok');
  }
  await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
});

test('start failure and timeout are execution_failed and clean up the group', {skip: macStartSkip}, async t => {
  for (const [name, source, timeout, expectedSignals] of [
    ['exit', 'process.exit(1)', 2000, [0]],
    ['timeout', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);", 250, ['SIGTERM', 'SIGKILL']],
  ]) {
    await t.test(name, async t => {
      const {start, dir, signals} = await cdpFixture(t, {source});
      await assert.rejects(start(timeout), startupFailure);
      assert.deepEqual(signals, expectedSignals);
      await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
    });
  }
});

test('stop skips termination signals when the exited CDP group no longer exists', {skip: macStartSkip}, async t => {
  const fixture = await cdpFixture(t);
  const record = await fixture.start();
  const exit = once(fixture.child, 'exit');
  fixture.child.kill('SIGTERM');
  await exit;
  assert.equal(await record.stop(), 'ok');
  assert.deepEqual(fixture.signals, [0]);
  await assert.rejects(fs.lstat(fixture.dir), {code: 'ENOENT'});
});

test('stop returns warning when removal fails', {skip: macStartSkip}, async t => {
  const {start} = await cdpFixture(t, {removeFails: true});
  assert.equal(await (await start()).stop(), 'warning');
});

test('services file is written 0600 and refuses an existing file', async () => {
  const {writeServicesFile} = await hostService();
  const scratch = await fs.mkdtemp(path.join(tmpdir(), 'arc-t5-services-'));
  const file = path.join(scratch, 'services.json');
  await writeServicesFile(scratch, [{id: cdp, endpoint}]);
  if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {[cdp]: endpoint});
  await assert.rejects(writeServicesFile(scratch, []), {code: 'EEXIST'});
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {[cdp]: endpoint});
});

test('renderSandboxProfile rejects quotes and newlines in paths', {skip: process.platform === 'win32' && 'macOS-only: renders a Seatbelt (sandbox-exec) profile, which is never used on win32 (D13); the tests also need paths that Windows cannot create'}, async () => {
  const {renderSandboxProfile} = await hostService();
  const root = await fs.mkdtemp(path.join(tmpdir(), 'arc-t5-profile-'));
  for (const character of ['"', '\\', '\n', '\r']) {
    const bad = path.join(root, `bad${character}path`);
    await fs.mkdir(bad);
    assert.throws(() => renderSandboxProfile({kind: 'cdp', userHome: bad, dataDir: root}), /invalid sandbox profile path/);
    assert.throws(() => renderSandboxProfile({kind: 'cdp', userHome: root, dataDir: bad}), /invalid sandbox profile path/);
  }
});

test('chromium profile matches the MI-B form', {skip: process.platform === 'win32' && 'macOS-only: renders a Seatbelt (sandbox-exec) profile, which is never used on win32 (D13); the tests also need paths that Windows cannot create'}, async t => {
  const {renderSandboxProfile} = await hostService();
  const root = await scratchDir(t);
  const userHome = path.join(root, 'home');
  const dataDir = path.join(root, 'data');
  const bundleDir = path.join(userHome, 'Library/Caches/ms-playwright/chromium_headless_shell-1255');
  const globalPackage = path.join(userHome, 'node/lib/node_modules/playwright');
  const nodeDir = path.join(userHome, 'node');
  const nodeBin = path.join(nodeDir, 'bin');
  const nodeFile = path.join(nodeBin, 'node');
  const nodeLink = path.join(root, 'node-link');
  for (const dir of [dataDir, bundleDir, globalPackage, nodeBin]) await fs.mkdir(dir, {recursive: true});
  await fs.writeFile(nodeFile, '');
  await fs.symlink(nodeFile, nodeLink);
  const bundleDirs = [bundleDir, globalPackage];
  assert.equal(renderSandboxProfile({kind: 'playwright', browser: 'chromium', userHome, dataDir, bundleDirs, readFiles: [nodeLink]}), [
    '(version 1)',
    '(allow default)',
    `(deny file-read* file-write* (subpath "${userHome}"))`,
    `(allow file-read* (subpath "${bundleDir}"))`,
    `(allow file-read* (subpath "${globalPackage}"))`,
    `(allow file-read* (literal "${nodeFile}"))`,
    `(allow file-read-metadata (literal "${userHome}"))`,
    `(allow file-read-metadata (literal "${userHome}/Library"))`,
    `(allow file-read-metadata (literal "${userHome}/Library/Caches"))`,
    `(allow file-read-metadata (literal "${userHome}/Library/Caches/ms-playwright"))`,
    `(allow file-read-metadata (literal "${nodeDir}"))`,
    `(allow file-read-metadata (literal "${nodeBin}"))`,
    `(allow file-read-metadata (literal "${nodeDir}/lib"))`,
    `(allow file-read-metadata (literal "${nodeDir}/lib/node_modules"))`,
    `(allow file-read* file-write* (subpath "${dataDir}"))`,
    '(deny network-outbound)',
    '(allow network-outbound (remote ip "localhost:*"))',
    '',
  ].join('\n'));
});

test('chromium profile rejects unsafe paths and an empty bundle list', {skip: process.platform === 'win32' && 'macOS-only: renders a Seatbelt (sandbox-exec) profile, which is never used on win32 (D13); the tests also need paths that Windows cannot create'}, async t => {
  const {renderSandboxProfile} = await hostService();
  const root = await scratchDir(t);
  const input = {kind: 'playwright', browser: 'chromium', userHome: root, dataDir: root, bundleDirs: [root]};
  for (const character of ['"', '\\', '\n', '\r']) {
    const bad = path.join(root, `bad${character}path`);
    await fs.mkdir(bad);
    for (const override of [{userHome: bad}, {dataDir: bad}, {bundleDirs: [bad]}]) {
      assert.throws(() => renderSandboxProfile({...input, ...override}), /invalid sandbox profile path/);
    }
  }
  assert.throws(() => renderSandboxProfile({...input, bundleDirs: []}));
});

test('chromium profile rejects unsafe readFiles paths and symlink targets', {skip: process.platform === 'win32' && 'macOS-only: renders a Seatbelt (sandbox-exec) profile, which is never used on win32 (D13); the tests also need paths that Windows cannot create'}, async t => {
  const {renderSandboxProfile} = await hostService();
  const root = await scratchDir(t);
  const input = {kind: 'playwright', browser: 'chromium', userHome: root, dataDir: root, bundleDirs: [root]};
  for (const [index, character] of ['"', '\\', '\n', '\r'].entries()) {
    const bad = path.join(root, `bad${character}file`);
    const link = path.join(root, `link-${index}`);
    await fs.writeFile(bad, '');
    await fs.symlink(bad, link);
    for (const filename of [bad, link]) {
      assert.throws(() => renderSandboxProfile({...input, readFiles: [filename]}), /invalid sandbox profile path/);
    }
  }
});

test('firefox and webkit profiles remain unmeasured', async () => {
  const {renderSandboxProfile} = await hostService();
  for (const browser of otherBrowsers) {
    assert.throws(() => renderSandboxProfile({kind: 'playwright', browser}), {message: 'playwright sandbox profile unmeasured (MI-B)'});
  }
});

const playwrightEndpoint = {wsEndpoint: 'ws://127.0.0.1:41999/guid', version: '1.65.2'};
const readyLine = JSON.stringify(playwrightEndpoint) + '\n';

async function playwrightFixture(t, {respond = child => child.stdout.write(readyLine), signalFails, removeFails, env} = {}) {
  const {hostDirFor, startHostService} = await hostService();
  const dispatchId = randomUUID();
  const hostDir = hostDirFor(dispatchId);
  await fs.mkdir(hostDir, {mode: 0o700});
  t.after(() => fs.rm(hostDir, {recursive: true, force: true}));
  const userHome = await scratchDir(t);
  const root = path.join(userHome, 'global');
  const name = 'playwright';
  await fs.mkdir(path.join(root, name), {recursive: true});
  await fs.mkdir(path.join(userHome, 'Library/Caches/ms-playwright/chromium_headless_shell-1255'), {recursive: true});
  const dir = path.join(hostDir, playwright);
  const child = Object.assign(new EventEmitter(), {
    pid: 12345, stdout: new PassThrough(), exitCode: null, signalCode: null,
    unref: t.mock.fn(),
  });
  const destroy = t.mock.method(child.stdout, 'destroy');
  t.after(() => child.stdout.destroy());
  const signals = [];
  const spawn = t.mock.fn(() => {
    setImmediate(() => respond(child));
    return child;
  });
  const start = (timeoutMs = 2000, home = userHome, persist = null) => startHostService({
    id: playwright, dispatchId, userHome: home, timeoutMs, persist, env,
    io: {
      platform: 'darwin',
      resolveGlobalPlaywright: () => ({root, name, version: playwrightEndpoint.version}),
      spawn,
      kill(pid, signal) {
        signals.push([pid, signal]);
        if (signalFails && signal === 'SIGTERM') throw Object.assign(Error('signal failed'), {code: 'EPERM'});
      },
      sleep: async () => {},
      async removeDir(filename) {
        if (removeFails) throw Object.assign(Error('removal failed'), {code: 'EACCES'});
        await fs.rm(filename, {recursive: true});
      },
    },
  });
  return {start, hostDir, dir, spawn, signals, pid: child.pid, root, name, userHome, child, destroy};
}

test('without persist the playwright spawn arguments and listeners are unchanged', {skip: macStartSkip}, async t => {
  const {start, hostDir, dir, spawn, root, name, child, destroy} = await playwrightFixture(t, {respond(child) {
    child.stdout.write(readyLine.slice(0, 10));
    child.stdout.write(readyLine.slice(10) + 'ignored second line\n');
  }});
  const record = await start();
  try {
    assert.deepEqual(record.endpoint, playwrightEndpoint);
    const profile = path.join(dir, 'chromium.sb');
    const launcher = path.join(dir, 'launch.mjs');
    assert.deepEqual(spawn.mock.calls.map(call => call.arguments), [[sandbox, [
      '-f', profile, await fs.realpath(process.execPath), launcher, root, name, 'chromium', dir,
    ], {cwd: hostDir, detached: true, stdio: ['ignore', 'pipe', 'ignore'], shell: false,
      env: Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'PLAYWRIGHT_BROWSERS_PATH')),
    }]]);
    assert.equal(child.listenerCount('exit'), 1);
    assert.equal(child.listenerCount('error'), 1);
    assert.equal(destroy.mock.callCount(), 0);
    assert.equal(child.unref.mock.callCount(), 0);
    if (process.platform !== 'win32') for (const file of [launcher, profile]) assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
  } finally {
    await record.stop();
  }
});

test('persist detaches the playwright child after the endpoint', {skip: macStartSkip}, async t => {
  const {start, spawn, child, destroy} = await playwrightFixture(t);
  child.unref.mock.mockImplementation(() => {
    assert.equal(destroy.mock.callCount(), 1);
    assert.equal(child.listenerCount('exit'), 0);
    assert.equal(child.listenerCount('error'), 0);
    for (const event of ['data', 'end', 'error']) assert.equal(child.stdout.listenerCount(event), 0);
  });
  const record = await start(2000, undefined, {maxLifetimeMs: 1200000});
  try {
    assert.equal(spawn.mock.calls[0].arguments[1].at(-1), '1200000');
    assert.equal(child.unref.mock.callCount(), 1);
  } finally {
    await record.stop();
  }
});

test('persist is refused for cdp without spawning', {skip: macStartSkip}, async t => {
  const {hostDirFor, startHostService} = await hostService();
  const dispatchId = randomUUID();
  const hostDir = hostDirFor(dispatchId);
  const userHome = await scratchDir(t);
  await fs.mkdir(hostDir, {mode: 0o700});
  t.after(() => fs.rm(hostDir, {recursive: true, force: true}));
  const spawn = t.mock.fn(() => { throw Error('unexpected spawn'); });
  await assert.rejects(startHostService({id: cdp, dispatchId, userHome, persist: {maxLifetimeMs: 100}, io: {platform: 'darwin', spawn}}),
    startupFailure);
  assert.equal(spawn.mock.callCount(), 0);
  assert.deepEqual(await fs.readdir(hostDir), []);
});

test('persist requires a positive safe integer lifetime', {skip: macStartSkip}, async t => {
  const {start, hostDir, spawn} = await playwrightFixture(t);
  for (const persist of [{}, {maxLifetimeMs: 0}, {maxLifetimeMs: -1}, {maxLifetimeMs: 1.5},
    {maxLifetimeMs: '100'}, {maxLifetimeMs: Number.MAX_SAFE_INTEGER + 1}]) {
    await assert.rejects(start(2000, undefined, persist), startupFailure);
  }
  assert.equal(spawn.mock.callCount(), 0);
  assert.deepEqual(await fs.readdir(hostDir), []);
});

test('persist rejects a lifetime above the timer limit before spawning', {skip: macStartSkip}, async t => {
  const {start, hostDir, spawn} = await playwrightFixture(t);
  await assert.rejects(start(2000, undefined, {maxLifetimeMs: 2147483648}).then(record => record.stop()), startupFailure);
  assert.equal(spawn.mock.callCount(), 0);
  assert.deepEqual(await fs.readdir(hostDir), []);
});

test('playwright start returns the client package path and name', {skip: macStartSkip}, async t => {
  const {start, root} = await playwrightFixture(t);
  const record = await start();
  try {
    assert.deepEqual(record.client, {packageJson: path.join(root, 'playwright', 'package.json'), name: 'playwright'});
  } finally {
    await record.stop();
  }
});

test('services file adds client only to playwright entries', async t => {
  const {writeServicesFile} = await hostService();
  const scratch = await scratchDir(t);
  const client = {packageJson: path.join(scratch, 'playwright', 'package.json'), name: 'playwright'};
  await writeServicesFile(scratch, [{id: cdp, endpoint}, {id: playwright, endpoint: playwrightEndpoint, client}]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(scratch, 'services.json'), 'utf8')), {
    [cdp]: endpoint,
    [playwright]: {...playwrightEndpoint, client},
  });
});

test('chromium start allows only the real Node executable when it is inside home', {skip: macStartSkip}, async t => {
  for (const scenario of ['inside home', 'outside home', 'symlinked home']) {
    await t.test(scenario, async t => {
      const {start, dir, userHome, spawn} = await playwrightFixture(t);
      const scratch = await scratchDir(t);
      const outsideHome = scenario === 'outside home';
      const nodeDir = path.join(outsideHome ? scratch : userHome, 'node');
      const nodeBin = path.join(nodeDir, 'bin');
      const nodeFile = path.join(nodeBin, 'node');
      await fs.mkdir(nodeBin, {recursive: true});
      await fs.writeFile(nodeFile, '');
      const nodeLink = path.join(scratch, 'node-link');
      await fs.symlink(nodeFile, nodeLink);
      const home = scenario === 'symlinked home' ? path.join(scratch, 'home-link') : userHome;
      if (home !== userHome) await fs.symlink(userHome, home, 'dir');

      const originalExecPath = process.execPath;
      if (scenario === 'inside home') process.execPath = nodeFile;
      else process.execPath = nodeLink;
      try {
        const record = await start(2000, home);
        try {
          assert.equal(spawn.mock.calls[0].arguments[1][2], nodeFile);
          const rules = (await fs.readFile(path.join(dir, 'chromium.sb'), 'utf8')).split('\n');
          assert.ok(!rules.includes(`(allow file-read* (subpath "${nodeDir}"))`));
          assert.equal(rules.includes(`(allow file-read* (literal "${nodeFile}"))`), !outsideHome);
          assert.equal(rules.includes(`(allow file-read-metadata (literal "${nodeBin}"))`), !outsideHome);
        } finally {
          await record.stop();
        }
      } finally {
        process.execPath = originalExecPath;
      }
    });
  }
});

test('chromium launcher receives the command environment with the browser override removed', {skip: macStartSkip}, async t => {
  const env = {PATH: '/arc-fixture/bin', PLAYWRIGHT_BROWSERS_PATH: '/arc-fixture/browsers'};
  const {start, spawn} = await playwrightFixture(t, {env});
  const record = await start();
  try {
    assert.deepEqual(spawn.mock.calls[0].arguments[2].env, {PATH: '/arc-fixture/bin'});
    assert.equal(env.PLAYWRIGHT_BROWSERS_PATH, '/arc-fixture/browsers');
  } finally {
    await record.stop();
  }
});

test('chromium start removes PLAYWRIGHT_BROWSERS_PATH from only the launcher environment', {skip: macStartSkip}, async t => {
  const {start, spawn, userHome} = await playwrightFixture(t);
  const override = path.join(userHome, 'other-browsers');
  const previous = process.env.PLAYWRIGHT_BROWSERS_PATH;
  process.env.PLAYWRIGHT_BROWSERS_PATH = override;
  try {
    const record = await start();
    try {
      const {env} = spawn.mock.calls[0].arguments[2];
      assert.ok(env);
      assert.equal(Object.hasOwn(env, 'PLAYWRIGHT_BROWSERS_PATH'), false);
      assert.equal(process.env.PLAYWRIGHT_BROWSERS_PATH, override);
    } finally {
      await record.stop();
    }
  } finally {
    if (previous === undefined) delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    else process.env.PLAYWRIGHT_BROWSERS_PATH = previous;
  }
});

test('chromium start is execution_failed and kills the group on timeout, early exit, invalid JSON or a non-loopback endpoint', {skip: macStartSkip}, async t => {
  for (const [label, respond] of [
    ['timeout', () => {}],
    ['early exit', child => child.emit('exit', 1, null)],
    ['invalid JSON', child => child.stdout.write('invalid\n')],
    ['non-loopback endpoint', child => child.stdout.write(readyLine.replace('127.0.0.1', '192.0.2.1'))],
    ['empty version', child => child.stdout.write(readyLine.replace('1.65.2', ''))],
  ]) {
    await t.test(label, async t => {
      const {start, signals, pid, dir} = await playwrightFixture(t, {respond});
      await assert.rejects(start(label === 'timeout' ? 30 : 2000), {...startupFailure, cleanup: 'ok'});
      assert.ok(signals.some(args => args[0] === -pid && args[1] === 'SIGTERM'));
      assert.ok(signals.some(args => args[0] === -pid && args[1] === 'SIGKILL'));
      await assert.rejects(fs.lstat(dir), {code: 'ENOENT'});
    });
  }
});

test('chromium stop returns ok, and warning on non-ESRCH signal failure or removal failure', {skip: macStartSkip}, async t => {
  for (const [label, options, expected] of [
    ['success', {}, 'ok'],
    ['signal failure', {signalFails: true}, 'warning'],
    ['removal failure', {removeFails: true}, 'warning'],
  ]) {
    await t.test(label, async t => {
      const {start} = await playwrightFixture(t, options);
      assert.equal(await (await start()).stop(), expected);
    });
  }
});

test('firefox and webkit start fail without spawning', async t => {
  const {startHostService} = await hostService();
  const spawn = t.mock.fn();
  for (const browser of otherBrowsers) {
    await assert.rejects(startHostService({id: 'browser-playwright-' + browser, dispatchId: randomUUID(), io: {spawn}}), startupFailure);
  }
  assert.equal(spawn.mock.callCount(), 0);
});

test('launcher source imports only node builtins and the global package', async () => {
  const {PLAYWRIGHT_LAUNCHER_SOURCE: source} = await hostService();
  assert.equal(typeof source, 'string');
  const imports = [...source.matchAll(/^\s*import\s+(?:[^'";\n]+\s+from\s+)?['"]([^'"]+)['"]/gm)];
  assert.ok(imports.length > 0);
  for (const [, specifier] of imports) assert.match(specifier, /^node:/);
  assert.doesNotMatch(source, /\bimport\s*\(|['"]\.\.?\//);
  assert.match(source, /createRequire\(path\.join\(root, name, (['"])package\.json\1\)\)/);
  assert.match(source, /\.chromium\.launchServer\(/);
});

async function launchPlaywrightFixture(t, lifetimeArgs = [], {ipc = false, reportTimer = false, signalOnAnnounce = false} = {}) {
  const {PLAYWRIGHT_LAUNCHER_SOURCE} = await hostService();
  const dir = await scratchDir(t);
  const root = path.join(dir, 'node_modules');
  const packageDir = path.join(root, 'playwright');
  const closeFile = path.join(dir, 'closed');
  const launcher = path.join(dir, 'launch.mjs');
  await fs.mkdir(packageDir, {recursive: true});
  await fs.writeFile(path.join(packageDir, 'package.json'), JSON.stringify({version: '1.65.2'}));
  await fs.writeFile(path.join(packageDir, 'index.js'), `
const {appendFileSync} = require('node:fs');
const {setTimeout: sleep} = require('node:timers/promises');
${reportTimer ? `const schedule = globalThis.setTimeout;
globalThis.setTimeout = (callback, delay, ...args) => {
  const timer = schedule(callback, delay, ...args);
  process.stderr.write(String(delay) + '\\n');
  return timer;
};` : ''}
${signalOnAnnounce ? `const write = process.stdout.write;
process.stdout.write = function (...args) {
  const written = write.apply(this, args);
  // Signal inside the announcing write: without a registered handler the default action kills the process here.
  process.kill(process.pid, 'SIGTERM');
  return written;
};` : ''}
exports.chromium = {async launchServer() {
  const handle = setInterval(() => {}, 1000);
  if (process.send) process.once('message', () => {
    process.stdout.emit('error', Object.assign(Error('closed stdout'), {code: 'EPIPE'}));
  });
  return {
    wsEndpoint() { return 'ws://127.0.0.1:1/x'; },
    async close() {
      appendFileSync(process.env.ARC_TEST_CLOSE_FILE, 'c');
      await sleep(200);
      clearInterval(handle);
    },
  };
}};
`);
  await fs.writeFile(launcher, PLAYWRIGHT_LAUNCHER_SOURCE);
  const child = spawn(process.execPath, [launcher, root, 'playwright', 'chromium', dir, ...lifetimeArgs], {
    env: {...process.env, ARC_TEST_CLOSE_FILE: closeFile, NODE_NO_WARNINGS: '1'},
    stdio: ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  const reaped = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await reaped;
  });
  return {child, closeFile, exit: () => child.exitCode !== null || child.signalCode !== null
    ? reaped : once(child, 'exit', {signal: AbortSignal.timeout(5000)})};
}

test('launcher exits 0 after maxLifetimeMs', async t => {
  const {closeFile, exit} = await launchPlaywrightFixture(t, ['200']);
  assert.deepEqual(await exit(), [0, null]);
  assert.equal(await fs.readFile(closeFile, 'utf8'), 'c');
});

test('launcher rejects a malformed lifetime with exit 2', async t => {
  for (const lifetime of ['-1', '1.5', '12345678901', 'abc']) {
    await t.test(lifetime, async t => {
      const {child, closeFile, exit} = await launchPlaywrightFixture(t, [lifetime]);
      child.stdout.once('data', () => child.kill('SIGTERM'));
      assert.deepEqual(await exit(), [2, null]);
      await assert.rejects(fs.access(closeFile), {code: 'ENOENT'});
    });
  }
});

test('launcher rejects a lifetime above the timer limit without closing a server', async t => {
  const {child, closeFile, exit} = await launchPlaywrightFixture(t, ['2147483648']);
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  assert.deepEqual(await exit(), [2, null], stderr);
  await assert.rejects(fs.access(closeFile), {code: 'ENOENT'});
});

test('launcher registers a timer at the lifetime limit', {skip: process.platform === 'win32' && "POSIX-only: asserts the launcher's SIGTERM handler; on win32 kill() ends the process without running handlers and this launcher is never started (D13, J47)"}, async t => {
  const {child, exit} = await launchPlaywrightFixture(t, ['2147483647'], {reportTimer: true});
  const [delay] = await once(child.stderr, 'data', {signal: AbortSignal.timeout(5000)});
  assert.equal(delay.toString(), '2147483647\n');
  const exited = exit();
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
});

test('launcher survives a closed stdout pipe', {skip: process.platform === 'win32' && "POSIX-only: asserts the launcher's SIGTERM handler; on win32 kill() ends the process without running handlers and this launcher is never started (D13, J47)"}, async t => {
  const {child, exit} = await launchPlaywrightFixture(t, [], {ipc: true});
  await once(child.stdout, 'data');
  child.stdout.destroy();
  child.send('report EPIPE');
  await sleep(300);
  assert.equal(child.exitCode, null);
  const exited = exit();
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
});

test('launcher closes once when the timer and a signal overlap', {skip: process.platform === 'win32' && "POSIX-only: asserts the launcher's SIGTERM handler; on win32 kill() ends the process without running handlers and this launcher is never started (D13, J47)"}, async t => {
  const {child, closeFile, exit} = await launchPlaywrightFixture(t, ['100']);
  await once(child.stdout, 'data');
  await sleep(120);
  assert.equal(await fs.readFile(closeFile, 'utf8'), 'c');
  const exited = exit();
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  assert.equal(await fs.readFile(closeFile, 'utf8'), 'c');
});

test('launcher without a lifetime argument runs until SIGTERM', {skip: process.platform === 'win32' && "POSIX-only: asserts the launcher's SIGTERM handler; on win32 kill() ends the process without running handlers and this launcher is never started (D13, J47)"}, async t => {
  const {child, closeFile, exit} = await launchPlaywrightFixture(t);
  await once(child.stdout, 'data');
  await sleep(500);
  assert.equal(child.exitCode, null);
  const exited = exit();
  child.kill('SIGTERM');
  assert.deepEqual(await exited, [0, null]);
  assert.equal(await fs.readFile(closeFile, 'utf8'), 'c');
});

const winTemp = 'C:\\Users\\u\\AppData\\Local\\Temp';
const winInject = (overrides = {}) => ({tmpdir: () => winTemp, realpath: x => x, owned: () => true, ...overrides});

test('T6-arc-temp-root: darwin keeps /private/tmp, win32 returns the verified Temp', async () => {
  const {arcTempRoot} = await hostService();
  assert.equal(arcTempRoot('darwin'), '/private/tmp');
  assert.equal(arcTempRoot('win32', winInject()), winTemp);
  const seen = [];
  assert.equal(arcTempRoot('win32', winInject({realpath: x => (seen.push(x), x.toUpperCase())})), winTemp.toUpperCase());
  assert.deepEqual(seen, [winTemp]);
});

test('T6-arc-temp-root: win32 rejects UNC, relative, non-owned and failing sources with scratch_unverified', async () => {
  const {arcTempRoot} = await hostService();
  const boom = () => { throw Error('boom'); };
  const cases = {
    unc: winInject({tmpdir: () => '\\\\srv\\share\\Temp'}),
    relative: winInject({tmpdir: () => 'Temp\\x'}),
    posix: winInject({tmpdir: () => '/tmp'}),
    'realpath result is UNC': winInject({realpath: () => '\\\\srv\\share\\Temp'}),
    'not owned': winInject({owned: () => false}),
    'tmpdir throws': winInject({tmpdir: boom}),
    'realpath throws': winInject({realpath: boom}),
    'owned throws': winInject({owned: boom}),
  };
  for (const [name, injection] of Object.entries(cases)) {
    assert.throws(() => arcTempRoot('win32', injection), {reasonCode: 'scratch_unverified'}, name);
  }
});

test('T6-arc-temp-root: path format is checked before the owner', async () => {
  const {arcTempRoot} = await hostService();
  let owner = 0;
  assert.throws(() => arcTempRoot('win32', winInject({tmpdir: () => '\\\\srv\\s', owned: () => { owner += 1; return true; }})),
    {reasonCode: 'scratch_unverified'});
  assert.equal(owner, 0);
});

test('T6-arc-temp-root: Playwright probe cwd is arcTempRoot', async () => {
  const {resolveGlobalPlaywright} = await hostService();
  let cwd;
  const run = (command, args, options) => { cwd = options.cwd; return {status: 1, stdout: '', stderr: ''}; };
  assert.equal(resolveGlobalPlaywright({run, platform: 'darwin'}), null);
  assert.equal(cwd, '/private/tmp');
  assert.equal(resolveGlobalPlaywright({run, platform: 'win32', temp: winInject()}), null);
  assert.equal(cwd, winTemp);
});

test('T6-arc-temp-root: an unverified Temp fails the Playwright probe with scratch_unverified and preflight reports it missing', async () => {
  const {resolveGlobalPlaywright, hostServicePreflight} = await hostService();
  const temp = winInject({owned: () => false});
  const run = () => assert.fail('npm must not run when Temp is unverified');
  assert.throws(() => resolveGlobalPlaywright({run, platform: 'win32', temp}), {reasonCode: 'scratch_unverified'});
  const io = {platform: 'darwin', access: async () => {}, resolveGlobalPlaywright: () => resolveGlobalPlaywright({run, platform: 'win32', temp})};
  assert.deepEqual(await hostServicePreflight({services: [playwright], userHome: '/home/u', io}),
    unavailableService(playwright, 'playwright_missing'));
});

test('T6-arc-temp-root: real Windows %TEMP% passes arcTempRoot',
  {skip: process.platform !== 'win32' && 'requires a real Windows %TEMP%'}, async () => {
    const {arcTempRoot} = await hostService();
    let root, failure;
    try { root = arcTempRoot(); } catch (error) { failure = error; }
    assert.equal(failure, undefined, `arcTempRoot failed: reasonCode=${failure?.reasonCode} message=${failure?.message} tmpdir=${tmpdir()}`);
    assert.ok(path.win32.isAbsolute(root), `root=${root}`);
  });

test('T6-arc-temp-root: real Windows Temp owned by Administrators is rejected with scratch_unverified',
  {skip: process.platform !== 'win32' && 'requires a real Windows Temp owner'}, async t => {
    const {arcTempRoot} = await hostService();
    const dir = await fs.mkdtemp(path.join(await fs.realpath(tmpdir()), 'arc-owner-'));
    t.after(() => fs.rm(dir, {recursive: true, force: true}));
    const probe = childProcess.spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '[System.IO.Directory]::GetAccessControl($env:ARC_PROBE_DIR).GetOwner([System.Security.Principal.NTAccount]).Value'],
    {encoding: 'utf8', env: {...process.env, PSModulePath: undefined, ARC_PROBE_DIR: dir}}); // drop the pwsh 7 module path; Windows PowerShell 5.1 uses its own
    const owner = probe.stdout?.trim();
    // Failing to read the owner is a failure; only a readable non-Administrators owner skips.
    assert.ok(probe.status === 0 && owner, `owner probe failed: status=${probe.status} stdout=${probe.stdout} stderr=${probe.stderr}`);
    if (owner !== 'BUILTIN\\Administrators') {
      t.skip(`a folder made by this token is owned by ${owner}, not Administrators`);
      return;
    }
    assert.throws(() => arcTempRoot('win32', {tmpdir: () => dir}), {reasonCode: 'scratch_unverified'});
  });

test('T6-arc-temp-root: the default owner check closes its fd when owned, not owned or throwing', async t => {
  const {arcTempRoot} = await hostService();
  const sentinel = path.join(await scratchDir(t), 'fd');
  await fs.writeFile(sentinel, '');
  const {openSync, fstatSync} = await import('node:fs');
  for (const [name, owner, ok] of [['owned', () => true, true], ['not owned', () => false, false], ['throws', () => { throw Error('boom'); }, false]]) {
    let fd;
    const native = {openRoot() { fd = openSync(path.dirname(sentinel), 'r'); return fd; }, ownerIsCurrentUser: owner};
    const call = () => arcTempRoot('win32', {tmpdir: () => winTemp, realpath: x => x, native});
    if (ok) assert.equal(call(), winTemp, name); else assert.throws(call, {reasonCode: 'scratch_unverified'}, name);
    assert.throws(() => fstatSync(fd), {code: 'EBADF'}, name);
  }
});

test('T7-win32-real: no host service passes preflight on Windows, so no BigInt host-services snapshot is ever written',
  {skip: process.platform !== 'win32' && 'requires a real Windows host', timeout: 120000}, async () => {
    // D13 and J47: the CDP and Playwright services depend on macOS paths (Chrome.app, sandbox-exec), so the
    // preflight holds and host-services.json (whose validDirIdentity and JSON.stringify cannot take BigInt) is never reached.
    const {hostServicePreflight} = await hostService();
    for (const service of [cdp, playwright]) {
      const result = await hostServicePreflight({services: [service], userHome: path.join(tmpdir(), 'arc-t7-home'), env: process.env});
      assert.equal(result?.reason, hold, `${service} passed the preflight on win32: ${JSON.stringify(result)}`);
      assert.equal(result.unavailable.length, 1, JSON.stringify(result));
    }
  });

const linuxTemp = (overrides = {}) => ({tmpdir: () => '/t/link', realpath: () => '/t/real', isDirectory: () => true, ...overrides});

test('arcTempRoot linux resolves os.tmpdir realpath', async () => {
  const {arcTempRoot} = await hostService();
  const seen = [];
  assert.equal(arcTempRoot('linux', linuxTemp({realpath: x => (seen.push(x), '/t/real'), isDirectory: dir => dir === '/t/real'})), '/t/real');
  assert.deepEqual(seen, ['/t/link']);
});

test('arcTempRoot linux default checks use the real temp directory', {skip: process.platform === 'win32' && 'POSIX paths: the linux row rejects win32 drive paths'}, async t => {
  const {arcTempRoot} = await hostService();
  const dir = await scratchDir(t);
  const file = path.join(dir, 'file');
  await fs.writeFile(file, '');
  assert.equal(arcTempRoot('linux', {tmpdir: () => dir}), dir);
  for (const source of [file, path.join(dir, 'missing')]) {
    assert.throws(() => arcTempRoot('linux', {tmpdir: () => source}), {reasonCode: 'scratch_unverified'}, source);
  }
});

test('arcTempRoot linux rejects relative, missing, file and non-absolute realpath', async () => {
  const {arcTempRoot} = await hostService();
  const boom = () => { throw Object.assign(Error('missing'), {code: 'ENOENT'}); };
  const cases = {
    relative: linuxTemp({tmpdir: () => 'tmp', realpath: x => x}),
    missing: linuxTemp({realpath: boom}),
    file: linuxTemp({isDirectory: () => false}),
    'stat fails': linuxTemp({isDirectory: boom}),
    'non-absolute realpath': linuxTemp({realpath: () => 't/real'}),
    'tmpdir throws': linuxTemp({tmpdir: boom}),
  };
  for (const [name, injection] of Object.entries(cases)) {
    assert.throws(() => arcTempRoot('linux', injection),
      {reasonCode: 'scratch_unverified', message: 'Temp directory could not be verified'}, name);
  }
});

test('hostDirFor keeps darwin name and adds uid on linux', async () => {
  const {hostDirFor} = await hostService();
  const id = 'ab-cd-ef12-3456';
  assert.equal(hostDirFor(id, {platform: 'darwin'}), '/private/tmp/arc-host-abcdef12');
  assert.equal(hostDirFor(id, {platform: 'win32'}), '/private/tmp/arc-host-abcdef12');
  assert.equal(hostDirFor(id, {platform: 'linux', uid: 1001, temp: linuxTemp()}), '/t/real/arc-host-1001-abcdef12');
  assert.throws(() => hostDirFor(id, {platform: 'linux', uid: 1001, temp: linuxTemp({isDirectory: () => false})}),
    {reasonCode: 'scratch_unverified'});
});

test('PREFLIGHT_PROBLEMS includes new codes', async () => {
  const {PREFLIGHT_PROBLEMS} = await hostService();
  for (const code of ['isolation_unavailable', 'scratch_unverified']) assert.ok(PREFLIGHT_PROBLEMS.includes(code), code);
});

test('linux playwright probe returns null when temp root is unverified', async () => {
  const {resolveGlobalPlaywright} = await hostService();
  const run = () => assert.fail('npm must not run when the temp root is unverified');
  assert.equal(resolveGlobalPlaywright({run, platform: 'linux', temp: linuxTemp({isDirectory: () => false})}), null);
});

test('playwright launcher registers signal handlers before announcing', {skip: process.platform === 'win32' && "POSIX-only: asserts the launcher's SIGTERM handler; on win32 kill() ends the process without running handlers and this launcher is never started (D13, J47)"}, async t => {
  for (const [name, lifetimeArgs] of [['no lifetime', []], ['elapsing lifetime', ['1']]]) {
    await t.test(name, async t => {
      const {closeFile, exit} = await launchPlaywrightFixture(t, lifetimeArgs, {signalOnAnnounce: true});
      assert.deepEqual(await exit(), [0, null]);
      assert.equal(await fs.readFile(closeFile, 'utf8'), 'c');
    });
  }
});

const relayVersion = {protocolVersion: '1.3', product: 'Chrome/158.0.8127.37', revision: '@r', userAgent: 'UA', jsVersion: '15.8'};

// The requests the relay makes for itself, one browser session per client connection (spec 9.4, J86).
const ATTACH = 'Target.attachToBrowserTarget', DETACH = 'Target.detachFromTarget';
const fromClients = received => received.filter(({method}) => !['Browser.getVersion', ATTACH, DETACH].includes(method));

// A CDP pipe peer: reads NUL-delimited JSON from toBrowser and answers on fromBrowser.
// While `hold` is set the session requests wait for the test to call answer().
function fakeBrowser({silent = false, version = relayVersion} = {}) {
  const toBrowser = new PassThrough(), fromBrowser = new PassThrough();
  const received = [];
  let parts = [], sessions = 0;
  const emit = message => fromBrowser.write(JSON.stringify(message) + '\0');
  const browser = {toBrowser, fromBrowser, received, emit, hold: false};
  // Like Chrome, the root session announces an attach or detach before answering it.
  browser.answer = ({id, method, params}) => {
    const attach = method === ATTACH;
    const sessionId = attach ? `browser-${++sessions}` : params.sessionId;
    emit({method: attach ? 'Target.attachedToTarget' : 'Target.detachedFromTarget', params: {sessionId}});
    emit({id, result: attach ? {sessionId} : {}});
    return sessionId;
  };
  const read = chunk => {
    let at = 0;
    for (let end = chunk.indexOf(0, at); end !== -1; end = chunk.indexOf(0, at)) {
      parts.push(chunk.subarray(at, end));
      const message = JSON.parse(Buffer.concat(parts).toString());
      parts = [];
      at = end + 1;
      received.push(message);
      // Answers are asynchronous, as they are on a real pipe.
      if (message.method === ATTACH || message.method === DETACH) {
        if (!browser.hold) queueMicrotask(() => browser.answer(message));
        continue;
      }
      if (silent) continue;
      emit(message.method === 'Browser.getVersion' ? {id: message.id, result: version}
        : {id: message.id, ...(message.sessionId && {sessionId: message.sessionId}), result: {echo: message.method}});
    }
    if (at < chunk.length) parts.push(chunk.subarray(at));
  };
  toBrowser.on('data', read);
  return browser;
}

async function startRelay(t, options) {
  const {startCdpRelay} = await hostService();
  const browser = fakeBrowser(options);
  const relay = await startCdpRelay({toBrowser: browser.toBrowser, fromBrowser: browser.fromBrowser, timeoutMs: 5000});
  t.after(() => relay.close());
  const {pathname} = new URL(JSON.parse((await httpGet(relay.port, '/json/version')).body).webSocketDebuggerUrl);
  return Object.assign(browser, {relay, port: relay.port, path: pathname});
}

function httpGet(port, requestPath, {method = 'GET', headers = {}, setHost = true} = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request({host: '127.0.0.1', port, path: requestPath, method, headers, setHost, agent: false}, response => {
      let body = '';
      response.setEncoding('utf8').on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({status: response.statusCode, body}));
    });
    request.on('error', reject);
    request.end();
  });
}

function clientFrame(opcode, payload = Buffer.alloc(0), {fin = true, mask = true, rsv = 0, declared = payload.length} = {}) {
  const extended = declared < 126 ? 0 : declared < 65536 ? 2 : 8;
  const header = Buffer.alloc(2 + extended + (mask ? 4 : 0));
  header[0] = (fin ? 0x80 : 0) | (rsv << 4) | opcode;
  header[1] = (mask ? 0x80 : 0) | (extended === 0 ? declared : extended === 2 ? 126 : 127);
  if (extended === 2) header.writeUInt16BE(declared, 2);
  if (extended === 8) header.writeBigUInt64BE(BigInt(declared), 2);
  if (!mask) return Buffer.concat([header, payload]);
  const key = Buffer.from([1, 2, 3, 4]);
  key.copy(header, 2 + extended);
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= key[i & 3];
  return Buffer.concat([header, masked]);
}

// Sends one raw upgrade request; resolves with the status and, on 101, a minimal frame client.
function rawUpgrade(t, port, requestPath, {host = `127.0.0.1:${port}`, headers = {}, method = 'GET', version = '1.1', head} = {}) {
  const lines = {
    ...(host === null ? {} : {Host: host}), Upgrade: 'websocket', Connection: 'Upgrade',
    'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers,
  };
  const request = [`${method} ${requestPath} HTTP/${version}`,
    ...Object.entries(lines).filter(([, value]) => value !== null).map(([name, value]) => `${name}: ${value}`), '', ''].join('\r\n');
  const socket = net.connect(port, '127.0.0.1');
  t.after(() => socket.destroy());
  let chunks = [], total = 0, status, wake = () => {}, ended = false;
  const take = length => {
    const buffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    chunks = [buffer.subarray(length)];
    total -= length;
    return buffer.subarray(0, length);
  };
  socket.on('data', chunk => { chunks.push(chunk); total += chunk.length; wake(); });
  socket.on('error', () => {});
  socket.on('close', () => { ended = true; wake(); });
  const until = async predicate => {
    for (;;) {
      const value = predicate();
      if (value !== undefined) return value;
      if (ended) return null;
      await new Promise(resolve => { wake = resolve; });
    }
  };
  let need = 2;
  const next = () => until(() => {
    if (total < need) return undefined;
    const head = chunks[0].length >= 10 ? chunks[0] : (chunks = [Buffer.concat(chunks)])[0];
    const short = head[1] & 127;
    const offset = short === 126 ? 4 : short === 127 ? 10 : 2;
    if (head.length < offset) return undefined;
    const length = short === 126 ? head.readUInt16BE(2) : short === 127 ? Number(head.readBigUInt64BE(2)) : short;
    if (total < offset + length) { need = offset + length; return undefined; }
    need = 2;
    const frame = take(offset + length);
    return {opcode: frame[0] & 15, fin: Boolean(frame[0] & 128), masked: Boolean(frame[1] & 128), payload: frame.subarray(offset)};
  });
  socket.write(head ? Buffer.concat([Buffer.from(request), head]) : request);
  return until(() => {
    const buffer = Buffer.concat(chunks);
    const end = buffer.indexOf('\r\n\r\n');
    if (end === -1) return undefined;
    const text = take(end + 4).toString();
    status = Number(text.split(' ')[1]);
    return text;
  }).then(response => ({
    status, response, socket, next,
    send: (opcode, payload, options) => socket.write(clientFrame(opcode, payload, options)),
    sendJson: message => socket.write(clientFrame(1, Buffer.from(JSON.stringify(message)))),
    nextJson: async () => {
      const frame = await next();
      assert.equal(frame?.opcode, 1);
      return JSON.parse(frame.payload.toString());
    },
    nextClose: async () => {
      const frame = await next();
      assert.equal(frame?.opcode, 8);
      return frame.payload.length ? frame.payload.readUInt16BE(0) : null;
    },
  }));
}

async function connected(t, relay) {
  const client = await rawUpgrade(t, relay.port, relay.path);
  assert.equal(client.status, 101);
  return client;
}

async function eventually(predicate, message) {
  const deadline = performance.now() + 5000;
  while (!predicate()) {
    assert.ok(performance.now() < deadline, message);
    await sleep(5);
  }
}

test('relay serves /json/version with tokenized browser url', async t => {
  const relay = await startRelay(t);
  assert.equal(relay.relay.url, `http://127.0.0.1:${relay.port}`);
  for (const host of [`127.0.0.1:${relay.port}`, `localhost:${relay.port}`]) {
    const {status, body} = await httpGet(relay.port, '/json/version', {headers: {Host: host}});
    assert.equal(status, 200, host);
    const version = JSON.parse(body);
    assert.match(version.webSocketDebuggerUrl, new RegExp(`^ws://127\\.0\\.0\\.1:${relay.port}/devtools/browser/[0-9a-f]{32}$`));
    assert.deepEqual({...version, webSocketDebuggerUrl: undefined}, {
      Browser: 'Chrome/158.0.8127.37', 'Protocol-Version': '1.3', 'User-Agent': 'UA', 'V8-Version': '15.8',
      'WebKit-Version': '@r', webSocketDebuggerUrl: undefined,
    });
  }
  assert.equal(relay.received.filter(message => message.method === 'Browser.getVersion').length, 1);
});

test('relay rejects foreign Host and any Origin', async t => {
  const relay = await startRelay(t);
  const {port} = relay;
  const hosts = [null, '', `LOCALHOST:${port}`, `127.0.0.1:${port + 1}`, `[::1]:${port}`, '127.0.0.1', `example.com:${port}`];
  for (const host of hosts) {
    const options = {setHost: false, headers: host === null ? {} : {Host: host}};
    assert.equal((await httpGet(port, '/json/version', options)).status, 403, `request Host ${host}`);
    assert.equal((await rawUpgrade(t, port, relay.path, {host})).status, 403, `upgrade Host ${host}`);
  }
  for (const origin of [`http://127.0.0.1:${port}`, 'null', '']) {
    assert.equal((await httpGet(port, '/json/version', {headers: {Origin: origin}})).status, 403, `request Origin ${origin}`);
    assert.equal((await rawUpgrade(t, port, relay.path, {headers: {oRiGiN: origin}})).status, 403, `upgrade Origin ${origin}`);
  }
  const duplicate = `127.0.0.1:${port}\r\nHost: 127.0.0.1:${port}`;
  assert.equal((await rawUpgrade(t, port, relay.path, {host: duplicate})).status, 403, 'duplicate Host');
  assert.equal((await rawUpgrade(t, port, relay.path, {host: null, version: '1.0'})).status, 403, 'HTTP/1.0 without Host');
  // An Origin after many headers must not be truncated away before the check.
  const filler = Object.fromEntries(Array.from({length: 2100}, (_, i) => [`a${i.toString(36)}`, '']));
  assert.equal((await rawUpgrade(t, port, relay.path, {headers: {...filler, Origin: 'null'}})).status, 403, 'late Origin');
  // Host and Origin are judged before the path, the single-connection rule and the handshake.
  assert.equal((await rawUpgrade(t, port, '/nope', {host: 'evil'})).status, 403);
  await connected(t, relay);
  assert.equal((await rawUpgrade(t, port, relay.path, {headers: {Origin: 'x'}})).status, 403);
});

test('relay returns 404 for other paths and tokens', async t => {
  const relay = await startRelay(t);
  const {port} = relay;
  const wrong = `/devtools/browser/${'0'.repeat(32)}`;
  for (const requestPath of ['/json/list', '/json', '/json/version?x=1', '/json/version/', '/devtools/page/abc', wrong, '/']) {
    assert.equal((await httpGet(port, requestPath)).status, 404, requestPath);
  }
  assert.equal((await httpGet(port, '/json/version', {method: 'POST'})).status, 404);
  for (const requestPath of [wrong, `${relay.path}?x=1`, '/devtools/page/abc', '/json/version']) {
    assert.equal((await rawUpgrade(t, port, requestPath)).status, 404, requestPath);
  }
  assert.equal((await rawUpgrade(t, port, relay.path, {method: 'POST'})).status, 404);
});

test('relay answers 400 to invalid handshakes and survives CONNECT', async t => {
  const relay = await startRelay(t);
  const {port} = relay;
  assert.equal((await httpGet(port, relay.path)).status, 400, 'no upgrade');
  for (const headers of [{Upgrade: 'h2c'}, {'Sec-WebSocket-Version': '8'}, {'Sec-WebSocket-Version': null},
    {'Sec-WebSocket-Key': null}, {'Sec-WebSocket-Key': 'short'}]) {
    assert.equal((await rawUpgrade(t, port, relay.path, {headers})).status, 400, JSON.stringify(headers));
  }
  assert.equal((await rawUpgrade(t, port, relay.path, {version: '1.0'})).status, 400, 'HTTP/1.0');
  const tunnel = await rawUpgrade(t, port, 'example.com:443', {method: 'CONNECT'});
  assert.equal(tunnel.response, null);
  const client = await connected(t, relay);
  assert.match(client.response, /Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK\+xOo=\r\n/i);
  // The single-connection rule comes before handshake validity.
  assert.equal((await rawUpgrade(t, port, relay.path, {headers: {'Sec-WebSocket-Key': null}})).status, 409);
  assert.equal((await httpGet(port, relay.path)).status, 409);
});

test('relay forwards CDP messages with id remapping', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  client.sendJson({id: 1, method: 'Target.getTargets'});
  assert.deepEqual(await client.nextJson(), {id: 1, result: {echo: 'Target.getTargets'}});
  client.sendJson({id: 1, method: 'Runtime.enable', sessionId: 'S', params: {a: 1}});
  assert.deepEqual(await client.nextJson(), {id: 1, sessionId: 'S', result: {echo: 'Runtime.enable'}});
  const ids = relay.received.map(message => message.id);
  assert.equal(new Set(ids).size, ids.length, 'relay ids are unique, including its own startup request');
  const {id, ...forwarded} = relay.received.at(-1);
  assert.deepEqual(forwarded, {method: 'Runtime.enable', sessionId: 'S', params: {a: 1}});
  // Unknown ids (including a second copy of the startup answer) are dropped; events pass unchanged.
  relay.emit({id: ids[0], result: relayVersion});
  relay.emit({id: 999, result: {}});
  relay.fromBrowser.write('not json\0null\0');
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'S'}});
  assert.deepEqual(await client.nextJson(), {method: 'Target.attachedToTarget', params: {sessionId: 'S'}});
  relay.emit({method: 'Target.targetCreated', params: {x: 1}, sessionId: 'S'});
  assert.deepEqual(await client.nextJson(), {method: 'Target.targetCreated', params: {x: 1}, sessionId: 'S'});
});

test('relay never delivers a closed connection response to the next one', async t => {
  const {startCdpRelay} = await hostService();
  const browser = fakeBrowser({silent: true});
  const starting = startCdpRelay({toBrowser: browser.toBrowser, fromBrowser: browser.fromBrowser, timeoutMs: 5000});
  await eventually(() => browser.received.length === 1, 'startup request');
  browser.emit({id: browser.received[0].id, result: relayVersion});
  const started = await starting;
  t.after(() => started.close());
  const {pathname} = new URL(JSON.parse((await httpGet(started.port, '/json/version')).body).webSocketDebuggerUrl);
  const address = {port: started.port, path: pathname};
  const first = await connected(t, address);
  first.sendJson({id: 7, method: 'A.a'});
  await eventually(() => fromClients(browser.received).length === 1, 'first request');
  first.send(8, Buffer.from([3, 232]));
  assert.equal(await first.nextClose(), 1000);
  const second = await connected(t, address);
  second.sendJson({id: 7, method: 'B.b'});
  await eventually(() => fromClients(browser.received).length === 2, 'second request');
  const [stale, fresh] = fromClients(browser.received);
  browser.emit({id: stale.id, sessionId: stale.sessionId, result: {stale: true}});
  browser.emit({id: fresh.id, sessionId: fresh.sessionId, result: {fresh: true}});
  assert.deepEqual(await second.nextJson(), {id: 7, result: {fresh: true}});
});

test('relay frames large, fragmented and split messages', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  for (const size of [100, 70000, 70 * 1024, 5 * 1024 * 1024]) {
    const data = 'a'.repeat(size);
    client.sendJson({id: size, method: 'M.m', params: {data}});
    assert.deepEqual(await client.nextJson(), {id: size, result: {echo: 'M.m'}});
    assert.equal(relay.received.at(-1).params.data.length, size);
    relay.emit({method: 'E.e', params: {data}});
    const frame = await client.next();
    assert.equal(frame.masked, false);
    assert.equal(frame.fin, true);
    assert.equal(JSON.parse(frame.payload).params.data, data);
  }

  // Three fragments with a ping in between, split at every byte, including inside a multi-byte character.
  const bytes = Buffer.from(JSON.stringify({id: 3, method: 'M.m', params: {data: '한글'}}));
  const cut = bytes.indexOf(Buffer.from('한')) + 1;
  const wire = Buffer.concat([
    clientFrame(1, bytes.subarray(0, cut), {fin: false}), clientFrame(9, Buffer.from('p')),
    clientFrame(0, bytes.subarray(cut, cut + 2), {fin: false}), clientFrame(0, bytes.subarray(cut + 2)),
  ]);
  client.socket.setNoDelay(true);
  for (const byte of wire) {
    client.socket.write(Buffer.from([byte]));
    await new Promise(setImmediate);
  }
  assert.deepEqual(await client.next(), {opcode: 10, fin: true, masked: false, payload: Buffer.from('p')});
  assert.deepEqual(await client.nextJson(), {id: 3, result: {echo: 'M.m'}});
  assert.equal(relay.received.at(-1).params.data, '한글');

  // Two messages in one chunk, then one message over three chunks splitting a character.
  relay.fromBrowser.write('{"method":"one"}\0{"method":"two"}\0');
  assert.deepEqual(await client.nextJson(), {method: 'one'});
  assert.deepEqual(await client.nextJson(), {method: 'two'});
  const event = Buffer.from('{"method":"셋"}\0');
  const at = event.indexOf(Buffer.from('셋'));
  for (const part of [event.subarray(0, at + 1), event.subarray(at + 1, at + 2), event.subarray(at + 2)]) relay.fromBrowser.write(part);
  assert.deepEqual(await client.nextJson(), {method: '셋'});

  // Many small chunks must stay linear.
  const large = Buffer.from(JSON.stringify({method: 'big', params: {data: 'b'.repeat(5 * 1024 * 1024)}}) + '\0');
  for (let offset = 0; offset < large.length; offset += 512) relay.fromBrowser.write(large.subarray(offset, offset + 512));
  assert.equal((await client.nextJson()).params.data.length, 5 * 1024 * 1024);
});

test('relay accepts a frame sent together with the upgrade request', async t => {
  const relay = await startRelay(t);
  const client = await rawUpgrade(t, relay.port, relay.path, {head: clientFrame(1, Buffer.from('{"id":4,"method":"H.h"}'))});
  assert.deepEqual(await client.nextJson(), {id: 4, result: {echo: 'H.h'}});
});

test('relay enforces frame rules', async t => {
  const {CDP_RELAY_MAX_MESSAGE_BYTES: max} = await hostService();
  assert.equal(max, 134217728);
  const relay = await startRelay(t);
  const text = Buffer.from('{"id":1,"method":"M.m"}');
  const cases = [
    ['unmasked', [clientFrame(1, text, {mask: false})], 1002],
    ['unmasked empty', [clientFrame(1, Buffer.alloc(0), {mask: false})], 1002],
    ['rsv', [clientFrame(1, text, {rsv: 4})], 1002],
    ['unknown opcode', [clientFrame(3, text)], 1002],
    ['unknown control opcode', [clientFrame(11, text)], 1002],
    ['binary', [clientFrame(2, text)], 1003],
    ['long ping', [clientFrame(9, Buffer.alloc(126))], 1002],
    ['fragmented ping', [clientFrame(9, Buffer.alloc(0), {fin: false})], 1002],
    ['continuation without start', [clientFrame(0, text)], 1002],
    ['text inside a fragmented message', [clientFrame(1, text, {fin: false}), clientFrame(1, text)], 1002],
    ['declared length over the maximum', [clientFrame(1, Buffer.alloc(0), {declared: max + 1})], 1009],
    ['declared length with high bits', [clientFrame(1, Buffer.alloc(0), {declared: 2 ** 63})], 1009],
    ['accumulated length over the maximum', [clientFrame(1, Buffer.from('a'), {fin: false}), clientFrame(0, Buffer.alloc(0), {declared: max})], 1009],
    ['invalid UTF-8', [clientFrame(1, Buffer.from([0x22, 0xff, 0x22]))], 1007],
    ['invalid JSON', [clientFrame(1, Buffer.from('{'))], 1007],
    ['unserializable nesting', [clientFrame(1, Buffer.from(`{"id":1,"params":${'['.repeat(1e6)}${']'.repeat(1e6)}}`))], 1007],
    ['no id', [clientFrame(1, Buffer.from('{"method":"M.m"}'))], 1008],
    ['non-integer id', [clientFrame(1, Buffer.from('{"id":"1","method":"M.m"}'))], 1008],
    ['not an object', [clientFrame(1, Buffer.from('null'))], 1008],
    ['one byte close payload', [clientFrame(8, Buffer.alloc(1))], 1002],
    ['reserved close code', [clientFrame(8, Buffer.from([3, 237]))], 1002],
    ['invalid close reason', [clientFrame(8, Buffer.from([3, 232, 0xff]))], 1007],
    ['empty close', [clientFrame(8)], null],
    ['close code echo', [clientFrame(8, Buffer.from([15, 160]))], 4000],
  ];
  const before = fromClients(relay.received).length;
  for (const [name, frames, code] of cases) {
    const client = await connected(t, relay);
    // A valid message after the violation must be ignored.
    client.socket.write(Buffer.concat([...frames, ...(name.startsWith('declared') || name.startsWith('accumulated') ? [] : [clientFrame(1, text)])]));
    assert.equal(await client.nextClose(), code, name);
    assert.equal(await client.next(), null, `${name}: socket closed`);
  }
  assert.equal(fromClients(relay.received).length, before, 'nothing reached the browser');
  const client = await connected(t, relay);
  client.send(10, Buffer.from('unsolicited'));
  client.send(9, Buffer.from('payload'));
  assert.deepEqual(await client.next(), {opcode: 10, fin: true, masked: false, payload: Buffer.from('payload')});
});

test('relay drops an oversized browser message and closes the client with 1009', async t => {
  const {CDP_RELAY_MAX_MESSAGE_BYTES: max} = await hostService();
  const relay = await startRelay(t);
  const first = await connected(t, relay);
  // The same chunk is written repeatedly, so the test itself stays small.
  const chunk = Buffer.alloc(1024 * 1024, 'a');
  // Nothing may be answered while the oversized message is still unterminated.
  relay.hold = true;
  for (let size = 0; size <= max; size += chunk.length) relay.fromBrowser.write(chunk);
  assert.equal(await first.nextClose(), 1009);
  const second = await connected(t, relay);
  relay.fromBrowser.write('tail of the oversized message\0');
  relay.answer(relay.received.findLast(message => message.method === ATTACH));
  relay.fromBrowser.write('{"method":"next"}\0');
  assert.deepEqual(await second.nextJson(), {method: 'next'});
});

test('relay allows one active websocket', async t => {
  const relay = await startRelay(t);
  const first = await connected(t, relay);
  assert.equal((await rawUpgrade(t, relay.port, relay.path)).status, 409);
  first.send(8);
  assert.equal(await first.nextClose(), null);
  const second = await connected(t, relay);
  // A client that vanishes without a close frame also frees the slot.
  second.socket.destroy();
  let status;
  const deadline = performance.now() + 5000;
  do {
    status = (await rawUpgrade(t, relay.port, relay.path)).status;
  } while (status === 409 && performance.now() < deadline);
  assert.equal(status, 101);
});

test('relay applies backpressure in both directions', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  const data = 'a'.repeat(256 * 1024), count = 64;
  client.socket.pause();
  for (let n = 0; n < count; n++) relay.emit({method: 'E.e', params: {n, data}});
  await eventually(() => relay.fromBrowser.isPaused(), 'browser pipe is paused while the client does not read');
  assert.ok(relay.fromBrowser.readableLength > data.length, 'messages wait in the source');
  client.socket.resume();
  for (let n = 0; n < count; n++) assert.equal((await client.nextJson()).params.n, n);

  relay.toBrowser.pause();
  for (let n = 0; n < count; n++) client.sendJson({id: n, method: 'M.m', params: {data}});
  await sleep(100);
  assert.ok(relay.toBrowser.writableLength + relay.toBrowser.readableLength < 16 * data.length, 'client socket is paused');
  relay.toBrowser.resume();
  for (let n = 0; n < count; n++) assert.equal((await client.nextJson()).id, n);
});

test('relay closes when the browser pipe ends', async t => {
  for (const [name, stop] of [
    ['end', relay => relay.fromBrowser.end()],
    ['read error', relay => relay.fromBrowser.destroy(Error('EPIPE'))],
    ['write error', relay => relay.toBrowser.destroy(Error('EPIPE'))],
  ]) {
    const relay = await startRelay(t);
    const client = await connected(t, relay);
    let resolved = 0;
    void relay.relay.closed.then(() => { resolved++; });
    stop(relay);
    assert.equal(await client.nextClose(), 1011, name);
    client.socket.end();
    await relay.relay.closed;
    await assert.rejects(httpGet(relay.port, '/json/version'), {code: 'ECONNREFUSED'}, name);
    await relay.relay.close();
    assert.equal(resolved, 1);
  }
});

test('relay close is idempotent and does not wait for an unresponsive client', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  const idle = net.connect(relay.port, '127.0.0.1');
  idle.on('error', () => {});
  t.after(() => idle.destroy());
  await once(idle, 'connect');
  client.socket.pause();
  for (let n = 0; n < 64; n++) relay.emit({method: 'E.e', params: {data: 'a'.repeat(256 * 1024)}});
  const started = performance.now();
  const closing = relay.relay.close();
  assert.equal(relay.relay.close(), closing);
  await closing;
  await relay.relay.closed;
  assert.ok(performance.now() - started < 4000);
  await assert.rejects(httpGet(relay.port, '/json/version'), {code: 'ECONNREFUSED'});
});

test('relay close sends 1001 to a responsive client', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  const closing = relay.relay.close();
  assert.equal(await client.nextClose(), 1001);
  await closing;
});

test('relay start fails when Browser.getVersion times out', async t => {
  const {startCdpRelay} = await hostService();
  // Watches only the servers created here; other tests' servers may still be closing.
  const createServer = t.mock.method(http, 'createServer');
  for (const [name, arrange] of [
    ['timeout', () => {}],
    ['pipe end', browser => browser.fromBrowser.end()],
    ['error answer', browser => browser.toBrowser.once('data', chunk => browser.emit({id: JSON.parse(chunk.subarray(0, -1)).id, error: {code: -1}}))],
  ]) {
    const browser = fakeBrowser({silent: true});
    arrange(browser);
    await assert.rejects(startCdpRelay({toBrowser: browser.toBrowser, fromBrowser: browser.fromBrowser, timeoutMs: name === 'timeout' ? 20 : 5000}),
      startupFailure, name);
  }
  const servers = createServer.mock.calls.map(call => call.result);
  t.after(() => servers.forEach(server => server.close()));
  assert.equal(servers.length, 3);
  // A listen started just before the rejection would have completed by now.
  await sleep(20);
  assert.deepEqual(servers.map(server => server.listening), [false, false, false]);
});

test('relay serves a standard WebSocket client', async t => {
  const relay = await startRelay(t);
  const socket = new WebSocket(`ws://127.0.0.1:${relay.port}${relay.path}`);
  t.after(() => socket.close());
  const opened = await new Promise(resolve => {
    socket.addEventListener('open', () => resolve('open'));
    socket.addEventListener('error', () => resolve('error'));
  });
  assert.equal(opened, 'open');
  const message = new Promise(resolve => socket.addEventListener('message', event => resolve(JSON.parse(event.data))));
  socket.send(JSON.stringify({id: 2, method: 'W.w'}));
  assert.deepEqual(await message, {id: 2, result: {echo: 'W.w'}});
  const closed = once(socket, 'close');
  socket.close(1000);
  assert.equal((await closed)[0].code, 1000);
});

const sessionRequests = (relay, method) => relay.received.filter(message => message.method === method);
const detached = relay => sessionRequests(relay, DETACH).map(message => message.params.sessionId);

async function closeNormally(client) {
  client.send(8, Buffer.from([3, 232]));
  assert.equal(await client.nextClose(), 1000);
}

test('relay attaches one browser session per connection and queues messages until it answers', async t => {
  const relay = await startRelay(t);
  relay.hold = true;
  const head = Buffer.concat([clientFrame(9, Buffer.from('h')), clientFrame(1, Buffer.from('{"id":1,"method":"A.a"}'))]);
  const client = await rawUpgrade(t, relay.port, relay.path, {head});
  assert.equal(client.status, 101);
  assert.equal((await client.next()).opcode, 10, 'a ping sent with the upgrade is answered at once');
  client.sendJson({id: 2, method: 'B.b'});
  client.send(9, Buffer.from('p'));
  client.sendJson({id: 3, method: 'C.c', sessionId: 'tab'});
  await sleep(50);
  const [attach, ...more] = sessionRequests(relay, ATTACH);
  assert.equal(more.length, 0);
  assert.equal(attach.sessionId, undefined);
  assert.equal(fromClients(relay.received).length, 0, 'nothing is forwarded before the session exists');
  const session = relay.answer(attach);
  await eventually(() => fromClients(relay.received).length === 3, 'queued messages');
  assert.deepEqual(fromClients(relay.received).map(({method, sessionId}) => [method, sessionId]),
    [['A.a', session], ['B.b', session], ['C.c', 'tab']]);
  assert.deepEqual(await client.nextJson(), {id: 1, result: {echo: 'A.a'}});
  // The ping that waited in the socket is answered once reading resumes.
  const rest = [await client.next(), await client.next(), await client.next()];
  assert.deepEqual(rest.filter(frame => frame.opcode === 10).map(frame => String(frame.payload)), ['p']);
  assert.deepEqual(rest.filter(frame => frame.opcode === 1).map(frame => JSON.parse(frame.payload)),
    [{id: 2, result: {echo: 'B.b'}}, {id: 3, sessionId: 'tab', result: {echo: 'C.c'}}]);
  assert.equal(sessionRequests(relay, ATTACH).length, 1);
});

test('relay hides the connection session from the client', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  // An empty sessionId would reach Chrome's root session, whose state outlives the connection.
  for (const [id, sessionId] of [[1, undefined], [2, ''], [3, null]]) {
    client.sendJson({id, method: 'M.m', sessionId});
    assert.deepEqual(await client.nextJson(), {id, result: {echo: 'M.m'}});
  }
  assert.deepEqual(fromClients(relay.received).map(message => message.sessionId), ['browser-1', 'browser-1', 'browser-1']);
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'tab'}});
  assert.deepEqual(await client.nextJson(), {method: 'Target.attachedToTarget', params: {sessionId: 'tab'}});
  relay.emit({method: 'Target.detachedFromTarget', sessionId: 'browser-1', params: {sessionId: 'tab'}});
  assert.deepEqual(await client.nextJson(), {method: 'Target.detachedFromTarget', params: {sessionId: 'tab'}});
  // The relay's own attach and detach announcements stay on the host.
  relay.emit({method: 'Target.attachedToTarget', params: {sessionId: 'other'}});
  relay.emit({method: 'Target.detachedFromTarget', params: {sessionId: 'other'}});
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'tab'}});
  assert.deepEqual(await client.nextJson(), {method: 'Target.attachedToTarget', params: {sessionId: 'tab'}});
  relay.emit({method: 'E.e', sessionId: 'tab'});
  assert.deepEqual(await client.nextJson(), {method: 'E.e', sessionId: 'tab'});
});

test('relay detaches the connection session exactly once however the connection ends', async t => {
  for (const [name, end] of [
    ['close frame', async client => { await closeNormally(client); client.socket.destroy(); }],
    ['socket destroyed', client => { client.socket.destroy(); }],
    ['socket ended', client => { client.socket.end(); }],
    ['protocol error', async client => { client.send(3); assert.equal(await client.nextClose(), 1002); }],
    ['oversized browser message', async (client, relay) => {
      const chunk = Buffer.alloc(1024 * 1024, 'a');
      for (let size = 0; size <= 134217728; size += chunk.length) relay.fromBrowser.write(chunk);
      relay.fromBrowser.write('\0');
      assert.equal(await client.nextClose(), 1009);
    }],
  ]) {
    await t.test(name, async t => {
      const relay = await startRelay(t);
      const client = await connected(t, relay);
      await end(client, relay);
      await eventually(() => detached(relay).length, 'detach');
      await sleep(20);
      assert.deepEqual(detached(relay), ['browser-1']);
      assert.equal(sessionRequests(relay, DETACH)[0].sessionId, undefined, 'detached from the root session');
      const ids = relay.received.map(message => message.id);
      assert.equal(new Set(ids).size, ids.length);
      await relay.relay.close();
      assert.deepEqual(detached(relay), ['browser-1']);
    });
  }
});

test('relay detaches a session whose connection ended before the attach answer', async t => {
  for (const [name, open] of [
    ['closed', async (t, relay) => {
      const client = await rawUpgrade(t, relay.port, relay.path,
        {head: Buffer.concat([clientFrame(1, Buffer.from('{"id":1,"method":"A.a"}')), clientFrame(8, Buffer.from([3, 232]))])});
      assert.equal(await client.nextClose(), 1000);
    }],
    // A paused socket notices a vanished client only after the answer resumes it.
    ['vanished', async (t, relay) => { (await connected(t, relay)).socket.destroy(); }],
  ]) {
    await t.test(name, async t => {
      const relay = await startRelay(t);
      relay.hold = true;
      await open(t, relay);
      assert.deepEqual(detached(relay), []);
      relay.answer(sessionRequests(relay, ATTACH)[0]);
      await eventually(() => detached(relay).length, 'detach');
      await sleep(20);
      assert.deepEqual(detached(relay), ['browser-1']);
      assert.deepEqual(fromClients(relay.received), [], 'nothing is sent for a connection that has ended');
    });
  }
});

test('relay sends no detach while it is closing', async t => {
  for (const [name, stop] of [['close', relay => relay.relay.close()], ['pipe end', relay => relay.fromBrowser.end()]]) {
    await t.test(name, async t => {
      const relay = await startRelay(t);
      const client = await connected(t, relay);
      await stop(relay);
      await client.nextClose();
      client.socket.end();
      await relay.relay.closed;
      assert.deepEqual(detached(relay), []);
    });
  }
});

test('relay keeps the previous connection session away from the next one', async t => {
  const relay = await startRelay(t);
  const first = await connected(t, relay);
  await closeNormally(first);
  relay.hold = true;
  const second = await connected(t, relay);
  // What Chrome still had queued for the first session, and a root event, arrive before the new session exists.
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'old-tab'}});
  relay.emit({method: 'Runtime.consoleAPICalled', sessionId: 'old-tab'});
  relay.emit({method: 'E.early'});
  relay.answer(sessionRequests(relay, ATTACH)[1]);
  relay.emit({method: 'E.e', sessionId: 'browser-2'});
  assert.deepEqual(await second.nextJson(), {method: 'E.e'});
});

test('relay drops events of an earlier connection that arrive after the new session exists', async t => {
  const relay = await startRelay(t);
  const first = await connected(t, relay);
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'old-tab'}});
  assert.equal((await first.nextJson()).method, 'Target.attachedToTarget');
  await closeNormally(first);
  relay.hold = true;
  const second = await connected(t, relay);
  relay.answer(sessionRequests(relay, ATTACH)[1]);
  relay.emit({method: 'E.connection', sessionId: 'browser-1'});
  relay.emit({method: 'E.tab', sessionId: 'old-tab'});
  // An unknown session cannot make another one known.
  relay.emit({method: 'Target.attachedToTarget', sessionId: 'old-tab', params: {sessionId: 'old-child'}});
  relay.emit({method: 'E.child', sessionId: 'old-child'});
  relay.emit({method: 'E.e', sessionId: 'browser-2'});
  assert.deepEqual(await second.nextJson(), {method: 'E.e'});
});

test('relay forwards events of this connection tabs and nested sessions until they detach', async t => {
  const relay = await startRelay(t);
  const client = await connected(t, relay);
  client.sendJson({id: 1, method: 'M.m'});
  await client.nextJson();
  const forwarded = async (message, expected = message) => {
    relay.emit(message);
    assert.deepEqual(await client.nextJson(), expected);
  };
  await forwarded({method: 'Target.attachedToTarget', sessionId: 'browser-1', params: {sessionId: 'tab'}},
    {method: 'Target.attachedToTarget', params: {sessionId: 'tab'}});
  await forwarded({method: 'Target.attachedToTarget', sessionId: 'tab', params: {sessionId: 'child'}});
  await forwarded({method: 'E.tab', sessionId: 'tab'});
  await forwarded({method: 'E.child', sessionId: 'child'});
  await forwarded({method: 'Target.detachedFromTarget', sessionId: 'tab', params: {sessionId: 'child'}});
  relay.emit({method: 'E.child', sessionId: 'child'});
  await forwarded({method: 'E.tab', sessionId: 'tab'});
  await forwarded({method: 'Target.detachedFromTarget', sessionId: 'browser-1', params: {sessionId: 'tab'}},
    {method: 'Target.detachedFromTarget', params: {sessionId: 'tab'}});
  relay.emit({method: 'E.tab', sessionId: 'tab'});
  await forwarded({method: 'E.root'});
});

test('relay closes with 1011 when the browser session cannot be kept', async t => {
  for (const [name, answer] of [['error', {error: {code: -32000}}], ['no session', {result: {}}]]) {
    await t.test(name, async t => {
      const relay = await startRelay(t);
      relay.hold = true;
      const first = await connected(t, relay);
      relay.emit({id: sessionRequests(relay, ATTACH)[0].id, ...answer});
      assert.equal(await first.nextClose(), 1011);
      relay.hold = false;
      const second = await connected(t, relay);
      second.sendJson({id: 1, method: 'M.m'});
      assert.deepEqual(await second.nextJson(), {id: 1, result: {echo: 'M.m'}});
      assert.equal(sessionRequests(relay, ATTACH).length, 2);
      assert.deepEqual(detached(relay), []);
    });
  }
  await t.test('detached by Chrome', async t => {
    const relay = await startRelay(t);
    const client = await connected(t, relay);
    relay.emit({method: 'Target.detachedFromTarget', params: {sessionId: 'browser-1'}});
    assert.equal(await client.nextClose(), 1011);
    client.socket.destroy();
    await sleep(20);
    assert.deepEqual(detached(relay), [], 'the session is already gone');
  });
});

test('relay does not read a client before its session, even when the browser pipe drains', async t => {
  const relay = await startRelay(t);
  const data = 'a'.repeat(256 * 1024), count = 64;
  const first = await connected(t, relay);
  relay.toBrowser.pause();
  for (let n = 0; n < count; n++) first.sendJson({id: n, method: 'M.m', params: {data}});
  await sleep(50);
  relay.hold = true;
  relay.emit({method: 'Target.detachedFromTarget', params: {sessionId: 'browser-1'}});
  assert.equal(await first.nextClose(), 1011);
  first.socket.destroy();
  const second = await connected(t, relay);
  for (let n = 0; n < count; n++) second.sendJson({id: n, method: 'N.n', params: {data}});
  relay.toBrowser.resume();
  await sleep(200);
  assert.ok(second.socket.writableLength > data.length, 'the client is still not being read');
  relay.answer(sessionRequests(relay, ATTACH)[1]);
  for (let n = 0; n < count; n++) assert.equal((await second.nextJson()).id, n);
});

const chromeCandidates = ['/opt/google/chrome/chrome', '/usr/bin/google-chrome-stable', '/usr/bin/google-chrome'];
const fakeSandbox = '/arc/native/linux-x64-gnu/arc-sandbox';
const linuxPathSkip = process.platform === 'win32' && 'POSIX paths: the injected linux branch needs an absolute POSIX Temp directory';

// Replaces the realpath of the Chrome candidates only; a candidate without an entry does not exist.
function mockChrome(t, installed = {[chromeCandidates[0]]: chromeCandidates[0]}) {
  const realpath = fs.realpath;
  t.mock.method(fs, 'realpath', async (filename, ...args) => {
    if (!chromeCandidates.includes(filename)) return realpath(filename, ...args);
    if (installed[filename]) return installed[filename];
    throw Object.assign(Error('missing'), {code: 'ENOENT'});
  });
}

function setTmpdir(t, value) {
  const previous = process.env.TMPDIR;
  process.env.TMPDIR = value;
  t.after(() => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
  });
}

test('linux chrome discovery requires realpath under /opt/google/chrome', {skip: linuxPathSkip}, async t => {
  const {hostServicePreflight, resolveLinuxChrome, LINUX_CHROME_CANDIDATES, LINUX_CHROME_DIR, linuxCdpArgs} = await hostService();
  assert.deepEqual([...LINUX_CHROME_CANDIDATES], chromeCandidates);
  assert.equal(LINUX_CHROME_DIR, '/opt/google/chrome');
  assert.deepEqual(linuxCdpArgs('/d/udd'), ['--headless=new', '--remote-debugging-pipe', '--user-data-dir=/d/udd', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--no-sandbox', '--use-gl=swiftshader', 'about:blank']);
  const lookup = installed => ({
    realpath: async filename => {
      if (installed[filename]) return installed[filename];
      throw Object.assign(Error('missing'), {code: 'ENOENT'});
    },
    access: async () => {},
  });
  assert.equal(await resolveLinuxChrome(lookup({[chromeCandidates[1]]: '/opt/google/chrome/google-chrome'})),
    '/opt/google/chrome/google-chrome');
  for (const outside of ['/snap/bin/chromium', '/opt/google/chromex/chrome', '/opt/google/chrome']) {
    assert.equal(await resolveLinuxChrome(lookup({[chromeCandidates[2]]: outside})), null, outside);
  }
  // A candidate that is not executable is passed over.
  assert.equal(await resolveLinuxChrome({
    ...lookup({[chromeCandidates[0]]: chromeCandidates[0], [chromeCandidates[1]]: '/opt/google/chrome/google-chrome'}),
    access: async filename => {
      if (filename === chromeCandidates[0]) throw Object.assign(Error('denied'), {code: 'EACCES'});
    },
  }), '/opt/google/chrome/google-chrome');

  mockChrome(t, {[chromeCandidates[2]]: '/snap/bin/chromium'});
  assert.deepEqual(await hostServicePreflight({services: [cdp], io: {platform: 'linux', access: async () => {}}}),
    unavailableService(cdp, 'browser_missing'));
});

test('linux cdp preflight order', {skip: linuxPathSkip}, async t => {
  const {hostServicePreflight, PREFLIGHT_PROBLEMS} = await hostService();
  for (const code of ['landlock_unavailable', 'seccomp_unavailable']) assert.ok(PREFLIGHT_PROBLEMS.includes(code), code);
  const installed = {[chromeCandidates[0]]: chromeCandidates[0]};
  mockChrome(t, installed);
  const temp = os.tmpdir();
  setTmpdir(t, temp);
  const accessed = [], checked = [];
  const run = (overrides = {}) => hostServicePreflight({services: [cdp], io: {
    platform: 'linux',
    access: async filename => { accessed.push(filename); },
    resolveSandbox: () => fakeSandbox,
    runSandboxCheck: file => (checked.push(file), {status: 0, stdout: 'landlock-abi 8\n'}),
    ...overrides,
  }});
  const fails = () => { throw Error('no sandbox'); };
  // Every row also breaks what comes later, so only the order decides the problem.
  process.env.TMPDIR = path.join(temp, 'arc-missing-' + randomUUID());
  delete installed[chromeCandidates[0]];
  assert.deepEqual(await run({resolveSandbox: fails}), unavailableService(cdp, 'browser_missing'));
  installed[chromeCandidates[0]] = chromeCandidates[0];
  assert.deepEqual(await run({resolveSandbox: fails}), unavailableService(cdp, 'isolation_unavailable'));
  assert.deepEqual(checked, []);
  for (const [status, problem] of [[65, 'landlock_unavailable'], [66, 'seccomp_unavailable'], [1, 'isolation_unavailable'],
    [67, 'isolation_unavailable'], [null, 'isolation_unavailable']]) {
    assert.deepEqual(await run({runSandboxCheck: () => ({status, stdout: ''})}), unavailableService(cdp, problem), String(status));
  }
  assert.deepEqual(await run(), unavailableService(cdp, 'scratch_unverified'));
  process.env.TMPDIR = temp;
  assert.equal(await run(), null);
  assert.deepEqual(checked, [fakeSandbox, fakeSandbox]);
  assert.equal(accessed.includes(sandbox), false);
  assert.equal(accessed.includes(chrome), false);

  const spawnSync = t.mock.method(childProcess, 'spawnSync', () => ({status: 65, stdout: ''}));
  assert.deepEqual(await run({runSandboxCheck: undefined}), unavailableService(cdp, 'landlock_unavailable'));
  assert.deepEqual(spawnSync.mock.calls.map(call => call.arguments),
    [[fakeSandbox, ['--check'], {timeout: 10000, encoding: 'utf8', shell: false}]]);
});

test('linux cdp preflight without core native artifacts holds isolation_unavailable', {skip: linuxPathSkip}, async t => {
  const {hostServicePreflight} = await hostService();
  const {resolveNativeExecutableFrom} = await import('../../lib/runtime/host-native.mjs');
  mockChrome(t);
  const root = await scratchDir(t);
  await fs.mkdir(path.join(root, 'native'));
  await fs.writeFile(path.join(root, 'native', 'index.json'), JSON.stringify({artifacts: {'linux-x64-gnu': {}}}));
  let resolved = 0;
  const resolveSandbox = () => {
    resolved++;
    return resolveNativeExecutableFrom('arc-sandbox', {root, artifactDirectory: 'native',
      runtime: {platform: 'linux', arch: 'x64', node: '22.0.0', release: '6.8.0', glibc: '2.28'}});
  };
  assert.throws(resolveSandbox, {code: 'ARC_NATIVE_UNAVAILABLE'});
  const runSandboxCheck = () => assert.fail('no executable to check');
  assert.deepEqual(await hostServicePreflight({services: [cdp], io: {platform: 'linux', access: async () => {}, resolveSandbox, runSandboxCheck}}),
    unavailableService(cdp, 'isolation_unavailable'));
  assert.equal(resolved, 2);
});

// The injected linux start: a fake arc-sandbox child whose fd 3 and 4 are wired to the fake CDP pipe browser.
async function linuxCdpFixture(t, {browser = fakeBrowser(), onSpawn, spawnFails = false} = {}) {
  const {hostDirFor, startHostService} = await hostService();
  mockChrome(t);
  const dispatchId = randomUUID();
  const hostDir = hostDirFor(dispatchId, {platform: 'linux'});
  await fs.mkdir(hostDir, {mode: 0o700});
  t.after(() => fs.rm(hostDir, {recursive: true, force: true}));
  const child = new EventEmitter();
  Object.assign(child, spawnFails ? {} : {pid: 424242, stdio: [null, null, null, browser.toBrowser, browser.fromBrowser]});
  const servers = t.mock.method(http, 'createServer');
  const events = [];
  const spawn = t.mock.fn(() => {
    if (spawnFails) process.nextTick(() => child.emit('error', Object.assign(Error('spawn ENOENT'), {code: 'ENOENT'})));
    else if (onSpawn) setImmediate(() => onSpawn(child));
    return child;
  });
  const io = {
    platform: 'linux',
    access: async () => {},
    resolveSandbox: () => fakeSandbox,
    spawn,
    kill: (pid, signal) => { events.push([pid, signal, servers.mock.calls[0]?.result.listening]); },
    sleep: async ms => { events.push(['sleep', ms]); },
  };
  const dir = path.join(hostDir, cdp);
  const start = async (options = {}) => {
    const record = await startHostService({id: cdp, dispatchId, userHome: '/home/arc', io, ...options});
    t.after(() => record.stop());
    return record;
  };
  return {start, spawn, child, browser, events, servers, hostDir, dir, udd: path.join(dir, 'udd')};
}

test('linux cdp start spawns arc-sandbox with pipe stdio', {skip: linuxPathSkip}, async t => {
  const {start, spawn, browser, dir, udd} = await linuxCdpFixture(t);
  const pids = [];
  const env = {PATH: '/usr/bin', TMPDIR: '/elsewhere', XDG_CONFIG_HOME: '/elsewhere', XDG_CACHE_HOME: '/elsewhere'};
  const record = await start({env, onSpawn: pid => pids.push(pid)});
  assert.deepEqual(spawn.mock.calls.map(call => call.arguments), [[fakeSandbox, [
    '--exec-root', '/opt/google/chrome', '--data-dir', udd, '--', chromeCandidates[0],
    '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + udd, '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--no-sandbox', '--use-gl=swiftshader', 'about:blank',
  ], {
    detached: true, shell: false, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], cwd: udd,
    env: {PATH: '/usr/bin', TMPDIR: udd, XDG_CONFIG_HOME: udd, XDG_CACHE_HOME: udd},
  }]]);
  assert.equal(env.TMPDIR, '/elsewhere');
  assert.deepEqual(pids, [424242]);
  assert.deepEqual(Object.keys(record.endpoint), ['port', 'url']);
  assert.deepEqual({id: record.id, started: record.started}, {id: cdp, started: true});
  assert.equal(record.endpoint.url, `http://127.0.0.1:${record.endpoint.port}`);
  assert.equal((await httpGet(record.endpoint.port, '/json/version')).status, 200);
  assert.equal(browser.received[0].method, 'Browser.getVersion');
  assert.deepEqual(await fs.readdir(dir), ['udd']);
  assert.equal((await fs.stat(udd)).mode & 0o777, 0o700);
});

test('linux cdp waits at least 30 seconds to start', {skip: linuxPathSkip}, async t => {
  for (const [given, expected] of [[10000, 30000], [45000, 45000]]) {
    await t.test(String(given), async t => {
      const {start} = await linuxCdpFixture(t);
      const timers = t.mock.method(globalThis, 'setTimeout');
      await start({timeoutMs: given});
      const delays = timers.mock.calls.map(call => call.arguments[1]);
      assert.ok(delays.includes(expected), String(delays));
      if (given !== expected) assert.equal(delays.includes(given), false, String(delays));
    });
  }
});

test('cdp start on darwin keeps the given start timeout', {skip: macStartSkip}, async t => {
  const {start} = await cdpFixture(t, {source: 'setInterval(() => {}, 1000);'});
  const started = performance.now();
  await assert.rejects(start(100), startupFailure);
  assert.ok(performance.now() - started < 8000);
});

test('linux cdp stop is idempotent', {skip: linuxPathSkip}, async t => {
  const {start, events, browser, servers} = await linuxCdpFixture(t);
  const record = await start();
  const first = record.stop();
  assert.equal(record.stop(), first);
  assert.equal(await first, 'ok');
  assert.equal(await record.stop(), 'ok');
  // The relay is already closed when the group is signalled.
  assert.deepEqual(events, [[-424242, 'SIGTERM', false], ['sleep', CANCEL_GRACE_MS], [-424242, 'SIGKILL', false]]);
  assert.equal(servers.mock.callCount(), 1);
  assert.equal(browser.toBrowser.destroyed, true);
  assert.equal(browser.fromBrowser.destroyed, true);
  await assert.rejects(httpGet(record.endpoint.port, '/json/version'), {code: 'ECONNREFUSED'});
});

test('linux cdp persist is rejected', async t => {
  const {startHostService} = await hostService();
  const spawn = t.mock.fn();
  await assert.rejects(startHostService({id: cdp, dispatchId: randomUUID(), userHome: '/home/arc',
    persist: {maxLifetimeMs: 100}, io: {platform: 'linux', spawn}}), startupFailure);
  assert.equal(spawn.mock.callCount(), 0);
});

test('linux cdp start failure cleans up', {skip: linuxPathSkip, timeout: 20000}, async t => {
  const refusing = () => {
    const browser = fakeBrowser({silent: true});
    browser.toBrowser.once('data', chunk => browser.emit({id: JSON.parse(chunk.subarray(0, -1)).id, error: {code: -1}}));
    return browser;
  };
  for (const [name, options, signals] of [
    ['relay not ready', {browser: refusing()}, ['SIGTERM', 'SIGKILL']],
    ['browser exits first', {browser: fakeBrowser({silent: true}), onSpawn: child => child.emit('exit', 67, null)}, [0, 'SIGTERM', 'SIGKILL']],
    ['spawn error', {spawnFails: true}, []],
  ]) {
    await t.test(name, async t => {
      const fixture = await linuxCdpFixture(t, options);
      const started = performance.now();
      await assert.rejects(fixture.start(), {...startupFailure, cleanup: 'ok'});
      // Nothing waits for the 30 second start timeout.
      assert.ok(performance.now() - started < 10000);
      assert.deepEqual(fixture.events.filter(([first]) => first !== 'sleep').map(([, signal]) => signal), signals);
      assert.ok(fixture.servers.mock.calls.every(call => !call.result.listening));
      if (!options.spawnFails) assert.equal(fixture.browser.fromBrowser.destroyed, true);
    });
  }
});

test('linux cdp closes the relay when the browser exits, even while the pipe is paused', {skip: linuxPathSkip}, async t => {
  const {start, child, browser} = await linuxCdpFixture(t);
  const record = await start();
  const {port} = record.endpoint;
  const {pathname} = new URL(JSON.parse((await httpGet(port, '/json/version')).body).webSocketDebuggerUrl);
  const client = await rawUpgrade(t, port, pathname);
  assert.equal(client.status, 101);
  client.socket.pause();
  for (let n = 0; n < 64; n++) browser.emit({method: 'E.e', params: {data: 'a'.repeat(256 * 1024)}});
  await eventually(() => browser.fromBrowser.isPaused(), 'relay did not pause the pipe');
  child.emit('exit', 0, null);
  await assert.rejects(httpGet(port, '/json/version'), {code: 'ECONNREFUSED'});
  assert.equal(await record.stop(), 'ok');
});

test('linux cdp blocks home and external network through relay',
  {skip: (process.platform !== 'linux' || !process.env.ARC_LINUX_CDP_E2E) && 'requires linux, Chrome, arc-sandbox and ARC_LINUX_CDP_E2E', timeout: 180000}, async t => {
    const {hostDirFor, startHostService} = await hostService();
    const dispatchId = randomUUID();
    const hostDir = hostDirFor(dispatchId);
    await fs.mkdir(hostDir, {mode: 0o700});
    let record;
    // The browser stops before its directory is removed.
    t.after(async () => {
      await record?.stop();
      await fs.rm(hostDir, {recursive: true, force: true});
    });
    const marker = path.join(os.homedir(), `arc-cdp-marker-${dispatchId}.txt`);
    await fs.writeFile(marker, 'arc-home-marker', {flag: 'wx'});
    t.after(() => fs.rm(marker, {force: true}));
    // The host process can read the marker, so a failed navigation is the isolation's doing.
    assert.equal(await fs.readFile(marker, 'utf8'), 'arc-home-marker');

    let pid;
    record = await startHostService({id: cdp, dispatchId, userHome: os.homedir(), onSpawn: value => { pid = value; },
      io: {resolveSandbox: () => process.env.ARC_SANDBOX_BIN}});
    const {webSocketDebuggerUrl} = await (await fetch(`${record.endpoint.url}/json/version`)).json();
    const open = async () => {
      const socket = new WebSocket(webSocketDebuggerUrl);
      t.after(() => socket.close());
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve);
        socket.addEventListener('error', () => reject(Error('relay connection failed')));
      });
      return socket;
    };
    // A first client leaves auto-attach on; none of it may reach the next connection (J86).
    const first = await open();
    const enabled = new Promise(resolve => first.addEventListener('message', event => {
      if (JSON.parse(event.data).id === 1) resolve();
    }));
    first.send(JSON.stringify({id: 1, method: 'Target.setAutoAttach',
      params: {autoAttach: true, waitForDebuggerOnStart: true, flatten: true}}));
    await enabled;
    const firstClosed = once(first, 'close');
    first.close(1000);
    await firstClosed;

    const socket = await open();
    const pending = new Map();
    let lastId = 0, attached = 0;
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Target.attachedToTarget') attached++;
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    });
    const send = async (method, params, sessionId) => {
      const id = ++lastId;
      const answer = new Promise(resolve => pending.set(id, resolve));
      socket.send(JSON.stringify({id, method, params, sessionId}));
      const message = await answer;
      assert.equal(message.error, undefined, method);
      return message.result;
    };
    const {targetId} = await send('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await send('Target.attachToTarget', {targetId, flatten: true});
    await send('Page.enable', {}, sessionId);
    assert.equal(attached, 1, 'only the explicit attach is announced');
    const {result} = await send('Runtime.evaluate', {returnByValue: true, awaitPromise: true, expression: `new Promise(resolve => {
      const socket = new WebSocket('ws://example.com');
      let opened = 0, errors = 0;
      socket.onopen = () => { opened++; resolve({opened, errors}); };
      socket.onerror = () => { errors++; };
      socket.onclose = () => resolve({opened, errors});
    })`}, sessionId);
    assert.deepEqual(result.value, {opened: 0, errors: 1});
    const navigate = async url => (await send('Page.navigate', {url}, sessionId)).errorText;
    assert.equal(await navigate(pathToFileURL(marker).href), 'net::ERR_ACCESS_DENIED');
    assert.equal(await navigate('http://example.com/'), 'net::ERR_INTERNET_DISCONNECTED');

    assert.equal(await record.stop(), 'ok');
    const groupRows = () => childProcess.spawnSync('ps', ['-eo', 'pgid='], {encoding: 'utf8'}).stdout.split('\n')
      .filter(row => Number(row) === pid);
    await eventually(() => {
      try { process.kill(-pid, 0); return false; }
      catch (error) { return error.code === 'ESRCH' && groupRows().length === 0; }
    }, 'the browser process group survived stop');
  });
