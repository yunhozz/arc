import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {writeFakeNpm} from './fixtures/fake-npm.mjs';

const api = await import('../../lib/management/version-check.mjs');

function tmp(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc version check ')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  return root;
}
const answer = (version, name = '@yunhozz/arc') => `console.log(JSON.stringify(${JSON.stringify({name, version})}));`;
const unknown = (currentVersion, reason) => ({state: 'unknown', currentVersion, latestVersion: null, reason});
const mustNotRun = async () => { throw new Error('runNpm must not be called'); };

test('compares the latest version numerically', async t => {
  assert.equal(api.UPDATE_CHECK_TIMEOUT_MS, 10000);
  const root = tmp(t);
  const cases = [
    ['0.8.1', '0.9.0', 'available'],
    ['0.9.9', '0.10.0', 'available'],
    ['0.8.1', '0.8.1', 'current'],
    ['0.9.0', '0.8.9', 'current']
  ];
  for (const [current, latest, state] of cases) {
    const fake = writeFakeNpm(fs.mkdtempSync(path.join(root, 'n-')), `process.stderr.write('npm warn secret-warning\\n');${answer(latest)}`);
    const result = await api.checkUpdate({currentVersion: current, env: {PATH: fake.binDir}, cwd: root});
    assert.deepEqual(result, {state, currentVersion: current, latestVersion: latest, reason: null});
  }
});

test('an invalid current version never runs npm', async t => {
  const root = tmp(t);
  const {binDir} = writeFakeNpm(root, answer('0.9.0'));
  for (const value of ['', '1.2', 'v1.2.3', '1.2.3-rc.1', undefined]) {
    const result = await api.checkUpdate({currentVersion: value, env: {PATH: binDir}, cwd: root, runNpm: mustNotRun});
    assert.deepEqual(result, unknown(value ?? null, 'current_version_invalid'));
  }
});

test('a missing npm is npm_not_found', async t => {
  const root = tmp(t);
  const emptyPath = path.join(root, 'empty-path');
  const noNpm = path.join(root, 'no-npm');
  fs.mkdirSync(emptyPath);
  fs.mkdirSync(noNpm);
  const result = await api.checkUpdate({
    currentVersion: '0.8.1', env: {PATH: emptyPath}, cwd: root,
    execPath: path.join(noNpm, 'node'), runNpm: mustNotRun
  });
  assert.deepEqual(result, unknown('0.8.1', 'npm_not_found'));
});

test('a failed npm is npm_failed', async t => {
  const root = tmp(t);
  const sources = [
    `${answer('0.9.0')}process.exit(1);`,
    `${answer('0.9.0')}process.kill(process.pid, 'SIGKILL');setInterval(() => {}, 1000);`
  ];
  for (const source of sources) {
    const fake = writeFakeNpm(fs.mkdtempSync(path.join(root, 'n-')), source);
    const result = await api.checkUpdate({currentVersion: '0.8.1', env: {PATH: fake.binDir}, cwd: root});
    assert.deepEqual(result, unknown('0.8.1', 'npm_failed'));
  }
  const fake = writeFakeNpm(fs.mkdtempSync(path.join(root, 'n-')), answer('0.9.0'));
  const rejecting = async () => { throw Object.assign(new Error('Cannot start npm'), {code: 'ARC_NPM_START'}); };
  const result = await api.checkUpdate({currentVersion: '0.8.1', env: {PATH: fake.binDir}, cwd: root, runNpm: rejecting});
  assert.deepEqual(result, unknown('0.8.1', 'npm_failed'));
});

test('an unusable answer is invalid_response', async t => {
  const root = tmp(t);
  const outputs = ['', 'not json', JSON.stringify({name: 'other', version: '0.9.0'}), JSON.stringify({name: '@yunhozz/arc', version: '1.0.0-rc.1'})];
  for (const output of outputs) {
    const fake = writeFakeNpm(fs.mkdtempSync(path.join(root, 'n-')), `process.stdout.write(${JSON.stringify(output)});`);
    const result = await api.checkUpdate({currentVersion: '0.8.1', env: {PATH: fake.binDir}, cwd: root});
    assert.deepEqual(result, unknown('0.8.1', 'invalid_response'));
  }
});

test('the timeout aborts npm without waiting for it', async t => {
  const root = tmp(t);
  const {binDir} = writeFakeNpm(root, answer('0.9.0'));
  let signal;
  const hanging = (_cli, _args, options) => { signal = options.signal; return new Promise(() => {}); };
  const result = await api.checkUpdate({currentVersion: '0.8.1', env: {PATH: binDir}, cwd: root, timeoutMs: 20, runNpm: hanging});
  assert.deepEqual(result, unknown('0.8.1', 'timeout'));
  assert.equal(signal.aborted, true);
});

test('an npm that ignores SIGTERM still times out', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc version check ')));
  const pidFile = path.join(root, 'npm.pid');
  // One hook: the child is killed before its folder is removed.
  t.after(() => {
    try { process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 'SIGKILL'); } catch {}
    fs.rmSync(root, {recursive: true, force: true});
  });
  const source = `process.on('SIGTERM', () => {});
require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
setInterval(() => {}, 1000);`;
  const {binDir} = writeFakeNpm(root, source);
  const result = await api.checkUpdate({currentVersion: '0.8.1', env: {PATH: binDir}, cwd: root, timeoutMs: 5000});
  assert.deepEqual(result, unknown('0.8.1', 'timeout'));
  assert.equal(fs.existsSync(pidFile), true);
  assert.doesNotThrow(() => process.kill(Number(fs.readFileSync(pidFile, 'utf8')), 0));
});

test('npm runs in the given cwd with only the given environment', async t => {
  const root = tmp(t);
  const cwd = path.join(root, 'work dir');
  fs.mkdirSync(cwd);
  const record = path.join(root, 'record.json');
  const source = `require('node:fs').writeFileSync(${JSON.stringify(record)}, JSON.stringify({argv: process.argv.slice(2), cwd: process.cwd(), env: process.env}));${answer('0.9.0')}`;
  const {binDir} = writeFakeNpm(root, source);
  const env = {PATH: binDir, HOME: path.join(root, 'home'), ARC_GIVEN: 'yes'};
  process.env.ARC_PARENT_ONLY = 'leak';
  t.after(() => { delete process.env.ARC_PARENT_ONLY; });
  const result = await api.checkUpdate({currentVersion: '0.8.1', env, cwd});
  assert.deepEqual(result, {state: 'available', currentVersion: '0.8.1', latestVersion: '0.9.0', reason: null});
  const seen = JSON.parse(fs.readFileSync(record, 'utf8'));
  delete seen.env.__CF_USER_TEXT_ENCODING;
  assert.deepEqual(seen.argv, ['view', '@yunhozz/arc@latest', '--json']);
  assert.equal(seen.cwd, fs.realpathSync(cwd));
  assert.deepEqual(seen.env, env);
  assert.equal('ARC_PARENT_ONLY' in seen.env, false);
});

test('npm is found through PATH first and then next to Node', async t => {
  const root = tmp(t);
  const sub = name => { const dir = path.join(root, name); fs.mkdirSync(dir); return dir; };
  const script = sub('script');
  fs.writeFileSync(path.join(script, 'npm'), '#!/bin/sh\necho 9.9.9\n', {mode: 0o755});
  const viaPath = writeFakeNpm(sub('via-path'), answer('0.9.0'));
  const nextToNode = writeFakeNpm(sub('next-to-node'), answer('0.10.0'));
  const execpath = writeFakeNpm(sub('execpath'), answer('7.7.7'));
  const relative = writeFakeNpm(sub('relative'), answer('8.8.8'));
  const previous = process.cwd();
  process.chdir(path.join(root, 'relative'));
  t.after(() => process.chdir(previous));
  const execPath = path.join(nextToNode.binDir, 'node');
  const base = {currentVersion: '0.8.1', cwd: root, execPath};
  const found = (latest) => ({state: 'available', currentVersion: '0.8.1', latestVersion: latest, reason: null});
  const npm_execpath = execpath.cli;

  const first = await api.checkUpdate({...base, env: {PATH: ['bin', script, viaPath.binDir, nextToNode.binDir].join(path.delimiter), npm_execpath}});
  assert.deepEqual(first, found('0.9.0'));
  const notOnPath = await api.checkUpdate({...base, env: {PATH: script, npm_execpath}});
  assert.deepEqual(notOnPath, found('0.10.0'));
  const noPath = await api.checkUpdate({...base, env: {npm_execpath}});
  assert.deepEqual(noPath, found('0.10.0'));
  assert.ok(relative.binDir);
});
