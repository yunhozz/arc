import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {createManagementContext, executeOperation} from '../../lib/management/operations.mjs';
import {executeUpdate, prepareUpdate} from '../../lib/management/update.mjs';
import {createMcpStep} from '../../lib/management/mcp.mjs';
import {prepareOperation} from '../../lib/management/operations.mjs';
import {compositeContext, standalone, publish, assertStandalone} from './fixtures/install-mode.mjs';

const lockModule = pathToFileURL(path.resolve('lib/management/lock.mjs')).href;
const updateModule = pathToFileURL(path.resolve('lib/management/update.mjs')).href;
const {withManagementLock, readManagementLock, managementLockEnv} = await import(lockModule).catch(() => ({}));

function home(t) {
  const userHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-lock-')));
  t.after(() => fs.rmSync(userHome, {recursive: true, force: true}));
  return userHome;
}
const lockFile = userHome => path.join(userHome, '.arc/management.lock');
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
const base = userHome => ({userHome, cwd: userHome, env: {}});
const hold = (context, fn, operation = 'install') => withManagementLock(context, {holder: 'tui', operation}, fn);

test('lock file is created 0600 under 0700 ~/.arc with the schema content', async t => {
  const userHome = home(t);
  await hold(base(userHome), async locked => {
    assert.equal(fs.statSync(path.join(userHome, '.arc')).mode & 0o777, 0o700);
    assert.equal(fs.statSync(lockFile(userHome)).mode & 0o777, 0o600);
    const content = JSON.parse(fs.readFileSync(lockFile(userHome), 'utf8'));
    assert.deepEqual(Object.keys(content).sort(), ['holder', 'operation', 'pid', 'schema', 'startedAt']);
    assert.equal(content.schema, 1);
    assert.equal(content.pid, process.pid);
    assert.equal(content.holder, 'tui');
    assert.equal(content.operation, 'install');
    assert.ok(!Number.isNaN(Date.parse(content.startedAt)));
    assert.deepEqual(Object.keys(locked.managementLock).sort(), ['content', 'dev', 'ino', 'path']);
    assert.equal(readManagementLock(userHome).stale, false);
  });
  assert.equal(fs.existsSync(lockFile(userHome)), false);
  assert.equal(readManagementLock(userHome), null);
});

test('concurrent executeOperation returns ARC_MANAGEMENT_BUSY', async t => {
  const userHome = home(t);
  await hold(base(userHome), async () => {
    const result = await executeOperation(base(userHome), {kind: 'preset', plans: []});
    assert.equal(result.code, 1);
    assert.equal(result.exitSession, false);
    assert.equal(result.interrupted, false);
    assert.deepEqual(result.results, []);
    assert.equal(result.error.code, 'ARC_MANAGEMENT_BUSY');
    assert.match(result.messages[0], new RegExp(
      '^Another ARC management operation is running \\(holder tui, pid ' + process.pid + ', since \\d{4}-'));
  });
  await assert.rejects(async () => {
    await hold(base(userHome), () => hold(base(userHome), () => {}));
  }, {code: 'ARC_MANAGEMENT_BUSY'});
});

test('stale lock (ESRCH pid) is reclaimed once', async t => {
  const userHome = home(t);
  const write = pid => {
    fs.mkdirSync(path.join(userHome, '.arc'), {recursive: true, mode: 0o700});
    fs.writeFileSync(lockFile(userHome), JSON.stringify({
      schema: 1, pid, holder: 'mcp', operation: 'ensure', startedAt: new Date().toISOString(),
    }), {mode: 0o600});
  };
  write(deadPid());
  assert.equal(readManagementLock(userHome).stale, true);
  await hold(base(userHome), async () => {
    assert.equal(JSON.parse(fs.readFileSync(lockFile(userHome), 'utf8')).pid, process.pid);
    assert.deepEqual(fs.readdirSync(path.join(userHome, '.arc')), ['management.lock']);
  });
  // A live holder (EPERM counts as alive) is never reclaimed.
  write(process.ppid);
  await assert.rejects(hold(base(userHome), () => {}), {code: 'ARC_MANAGEMENT_BUSY'});
  // Stale again on the single retry: the first reclaim is followed by a competing stale file.
  write(deadPid());
  const real = fs.unlinkSync;
  let calls = 0;
  t.mock.method(fs, 'unlinkSync', (...args) => {
    real(...args);
    if (calls++ === 0) write(deadPid());
  });
  await assert.rejects(hold(base(userHome), () => {}), {code: 'ARC_MANAGEMENT_BUSY'});
});

test('empty or unparsable lock file: fresh is busy with its path, old is reclaimed, status reports corrupt', async t => {
  const userHome = home(t);
  fs.mkdirSync(path.join(userHome, '.arc'), {recursive: true, mode: 0o700});
  for (const content of ['', 'not json', '{"schema":2}']) {
    fs.writeFileSync(lockFile(userHome), content, {mode: 0o600});
    const status = readManagementLock(userHome);
    assert.equal(status.corrupt, true);
    assert.equal(status.path, lockFile(userHome));
    await assert.rejects(hold(base(userHome), () => {}), error => {
      assert.equal(error.code, 'ARC_MANAGEMENT_BUSY');
      assert.ok(error.message.includes(lockFile(userHome)), error.message);
      return true;
    });
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(lockFile(userHome), old, old);
    assert.equal(readManagementLock(userHome).stale, true);
    await hold(base(userHome), async () => {
      assert.equal(JSON.parse(fs.readFileSync(lockFile(userHome), 'utf8')).pid, process.pid);
    });
    assert.equal(fs.existsSync(lockFile(userHome)), false);
    assert.deepEqual(fs.readdirSync(path.join(userHome, '.arc')), []);
  }
});

test('busy operation message names the lock file', async t => {
  const userHome = home(t);
  await hold(base(userHome), async () => {
    const result = await executeOperation(base(userHome), {kind: 'preset', plans: []});
    assert.ok(result.messages[0].includes(lockFile(userHome)), result.messages[0]);
  });
});

test('reentry: switch→executeOperation and reapply→executeOperation do not deadlock', async t => {
  const userHome = home(t);
  await hold(base(userHome), async locked => {
    assert.equal(await hold(locked, async inner => {
      assert.equal(inner.managementLock, locked.managementLock);
      return 'ran';
    }), 'ran');
    // reapply builds its context by spreading its options, so the token must survive it.
    const spread = await createManagementContext({...locked, mcp: undefined});
    assert.equal(spread.managementLock, locked.managementLock);
    await assert.rejects(executeOperation(spread, {kind: 'unknown'}), {code: 'ARC_CLI_INPUT'});
    assert.equal(fs.existsSync(lockFile(userHome)), true);
  });
  assert.equal(fs.existsSync(lockFile(userHome)), false);
});

test('release unlinks only its own file identity', async t => {
  const userHome = home(t);
  await hold(base(userHome), async () => {
    fs.rmSync(lockFile(userHome));
    fs.writeFileSync(lockFile(userHome), '{"schema":1,"pid":1}');
  });
  assert.equal(fs.readFileSync(lockFile(userHome), 'utf8'), '{"schema":1,"pid":1}');
});

test('guarded skips locking when context.managementLock exists', async t => {
  const userHome = home(t);
  const mcp = createMcpStep({run: async () => ({code: 0}), packageRoot: path.resolve('.')});
  const token = {path: lockFile(userHome), dev: '0', ino: '0', content: '{}'};
  const result = await mcp.disable({...base(userHome), managementLock: token});
  assert.notEqual(result.reason, 'mcp_step_failed');
  assert.equal(fs.existsSync(lockFile(userHome)), false);
  await hold(base(userHome), async () => {
    const busy = await mcp.disable(base(userHome));
    assert.equal(busy.status, 'failed');
    assert.equal(busy.reason, 'management_busy');
    assert.equal(busy.holder, 'tui');
    assert.equal(busy.pid, process.pid);
    assert.deepEqual(busy.rows, ['MCP: failed (management_busy) — holder tui, pid ' + process.pid]);
  });
});

test('a corrupt lock reports its file path in the MCP row and omits holder and pid', async t => {
  const userHome = home(t);
  fs.mkdirSync(path.dirname(lockFile(userHome)), {recursive: true});
  fs.writeFileSync(lockFile(userHome), '');
  const future = new Date(Date.now() + 60000);
  fs.utimesSync(lockFile(userHome), future, future);
  const mcp = createMcpStep({run: async () => assert.fail('must not run'), packageRoot: path.resolve('.')});
  const busy = await mcp.disable(base(userHome));
  assert.equal(busy.status, 'failed');
  assert.equal(busy.reason, 'management_busy');
  assert.deepEqual(busy.rows, ['MCP: failed (management_busy) — lock file ' + lockFile(userHome)]);
  assert.equal(busy.lockPath, lockFile(userHome));
  assert.ok(!('holder' in busy) && !('pid' in busy));
});

function updateChild(userHome, env) {
  const script = `
    import {upgradeAndReapply} from ${JSON.stringify(updateModule)};
    import fs from 'node:fs';
    const userHome = process.argv[1];
    let seen;
    const api = {
      upgradeInstalledTargets: async () => ({version: '1.0.0', results: [{platform: 'codex', status: 'installed'}]}),
      reapplyConfiguration: async options => { seen = {token: Boolean(options.managementLock), file: fs.existsSync(userHome + '/.arc/management.lock')}; return {status: 'skipped'}; },
    };
    const code = await upgradeAndReapply({api, root: '/x', state: {}, output: process.stderr, error: process.stderr, signal: new AbortController().signal, env: process.env, cwd: userHome, userHome});
    console.log(JSON.stringify({code, seen}));
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script, userHome], {
    encoding: 'utf8', timeout: 30000, env: {PATH: process.env.PATH, ...env},
  });
  return {...result, report: result.stdout.trim() ? JSON.parse(result.stdout) : undefined};
}

test('update child path does not self-deadlock', async t => {
  const userHome = home(t);
  await hold(base(userHome), async locked => {
    const child = updateChild(userHome, {ARC_MANAGEMENT_LOCK: managementLockEnv(locked.managementLock)});
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(child.report, {code: 0, seen: {token: true, file: true}});
    assert.equal(fs.readFileSync(lockFile(userHome), 'utf8'), locked.managementLock.content);
  }, 'update');
  assert.equal(fs.existsSync(lockFile(userHome)), false);
});

test('executeUpdate hands the held lock to the child through ARC_MANAGEMENT_LOCK only', async t => {
  const userHome = home(t);
  const seen = [];
  const context = {
    ...base(userHome), packageRoot: process.cwd(), safeFs: {},
    collectInstalledState: () => ({targets: [{target: {platform: 'codex'}, snapshot: new Map()}], stateToken: 'a'.repeat(64)}),
    inspectNpmContext: async () => ({kind: 'global', packageRoot: '/package', npmCli: '/npm', prefix: '/prefix'}),
    resolveLatest: async () => ({version: '999.0.0'}),
    upgradeGlobal: async options => { seen.push(['global', options.env.ARC_MANAGEMENT_LOCK]); return {packageStatus: 'updated'}; },
    runUpgradeChild: async options => { seen.push(['child', options.env.ARC_MANAGEMENT_LOCK]); return {code: 0}; },
  };
  const prepared = await prepareUpdate(context);
  await executeUpdate(context, prepared);
  await hold(context, async locked => {
    await executeUpdate(locked, prepared);
    const {managementLock} = locked;
    assert.deepEqual(JSON.parse(seen.at(-1)[1]), {pid: process.pid, dev: managementLock.dev, ino: managementLock.ino});
  }, 'update');
  assert.deepEqual(seen.map(([name, value]) => [name, typeof value]), [
    ['global', 'undefined'], ['child', 'undefined'], ['global', 'undefined'], ['child', 'string']]);
});

test('forged or stale ARC_MANAGEMENT_LOCK is not adopted', async t => {
  const userHome = home(t);
  await hold(base(userHome), async locked => {
    const real = JSON.parse(managementLockEnv(locked.managementLock));
    for (const forged of [
      {...real, ino: real.ino + '1'}, {...real, dev: real.dev + '1'}, {...real, pid: real.pid + 1},
      {...real, pid: deadPid()},
    ]) {
      const child = updateChild(userHome, {ARC_MANAGEMENT_LOCK: JSON.stringify(forged)});
      assert.equal(child.report?.code, 1, child.stderr);
      assert.match(child.stderr, /Another ARC management operation is running/);
      assert.equal(fs.readFileSync(lockFile(userHome), 'utf8'), locked.managementLock.content);
    }
    const garbage = updateChild(userHome, {ARC_MANAGEMENT_LOCK: 'not json'});
    assert.equal(garbage.report?.code, 1, garbage.stderr);
  });
  // Matching identity but a dead owner: not adopted, the stale file is reclaimed and released again.
  fs.mkdirSync(path.join(userHome, '.arc'), {recursive: true, mode: 0o700});
  const pid = deadPid();
  fs.writeFileSync(lockFile(userHome), JSON.stringify({schema: 1, pid, holder: 'tui', operation: 'update', startedAt: new Date().toISOString()}));
  const stat = fs.statSync(lockFile(userHome), {bigint: true});
  const child = updateChild(userHome, {ARC_MANAGEMENT_LOCK: JSON.stringify({pid, dev: String(stat.dev), ino: String(stat.ino)})});
  assert.equal(child.report?.code, 0, child.stderr);
  assert.equal(fs.existsSync(lockFile(userHome)), false);
});

test('child without ARC_MANAGEMENT_LOCK acquires its own lock', async t => {
  const userHome = home(t);
  const child = updateChild(userHome, {});
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(child.report, {code: 0, seen: {token: true, file: true}});
  assert.equal(fs.existsSync(lockFile(userHome)), false);
});

test('full uninstall leaves no empty ~/.arc', async t => {
  const userHome = home(t);
  await hold(base(userHome), () => {}, 'uninstall');
  assert.equal(fs.existsSync(path.join(userHome, '.arc')), false);
  // A non-empty ~/.arc is kept and the failure is ignored.
  await hold(base(userHome), async () => {
    fs.mkdirSync(path.join(userHome, '.arc/runtime'));
  }, 'uninstall');
  assert.equal(fs.existsSync(path.join(userHome, '.arc/runtime')), true);
  assert.equal(fs.existsSync(lockFile(userHome)), false);
  // Other operations keep the empty directory.
  fs.rmdirSync(path.join(userHome, '.arc/runtime'));
  await hold(base(userHome), () => {}, 'install');
  assert.equal(fs.existsSync(path.join(userHome, '.arc')), true);
});

test('real switch operation re-enters the held lock through its nested executeOperation', async t => {
  const ctx = await compositeContext(t);
  await standalone(ctx);
  await publish(ctx);
  const prepared = await prepareOperation(ctx, {kind: 'install', target: 'codex', language: 'en', switchFromComposite: true});
  assert.equal(prepared.kind, 'switch');
  const lockSeen = [];
  const original = fs.openSync;
  t.mock.method(fs, 'openSync', (file, flags, ...rest) => {
    if (String(file) === lockFile(ctx.userHome) && typeof flags === 'string' && flags.includes('x')) lockSeen.push(file);
    return original(file, flags, ...rest);
  });
  const result = await executeOperation(ctx, prepared);
  assert.equal(result.code, 0, JSON.stringify(result));
  assert.notEqual(result.error?.code, 'ARC_MANAGEMENT_BUSY');
  assert.equal(result.messages[0], 'Mixed routing turned off.');
  assertStandalone(ctx);
  assert.equal(lockSeen.length, 1, 'only the outer call creates the lock; the nested call re-enters it');
  assert.equal(fs.existsSync(lockFile(ctx.userHome)), false);
});
