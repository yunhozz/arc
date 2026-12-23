import assert from 'node:assert/strict';
import childProcess, {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {EventEmitter, once} from 'node:events';
import fs from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {PassThrough} from 'node:stream';
import test from 'node:test';
import {setTimeout as sleep} from 'node:timers/promises';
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
  await assert.rejects(startHostService({id: cdp, dispatchId, userHome, persist: {maxLifetimeMs: 100}, io: {spawn}}),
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
