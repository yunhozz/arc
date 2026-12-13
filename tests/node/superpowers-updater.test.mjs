import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {sourceRoot} from './fixtures/static-references.mjs';

const updater = path.join(sourceRoot, 'scripts/update-superpowers.sh');

function runUpdater(t, {args = [], manifestStatus = 0, refreshFails = false} = {}) {
  assert.ok(fs.existsSync(updater), 'repository updater is missing');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc updater ')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const scripts = path.join(root, 'scripts');
  const installer = path.join(root, 'lib/installer');
  const cwd = path.join(root, 'another cwd');
  for (const directory of [scripts, installer, cwd]) fs.mkdirSync(directory, {recursive: true});

  const copied = path.join(scripts, 'update-superpowers.sh');
  fs.copyFileSync(updater, copied);
  fs.chmodSync(copied, fs.statSync(updater).mode & 0o777);

  const record = path.join(root, 'calls.jsonl');
  const recorder = `import {appendFileSync} from 'node:fs';
const record = call => appendFileSync(${JSON.stringify(record)}, JSON.stringify(call) + '\\n');
`;
  fs.writeFileSync(path.join(scripts, 'update-manifest.mjs'), `${recorder}
record({step: 'manifest', args: process.argv.slice(2)});
process.exitCode = ${manifestStatus};
`);
  fs.writeFileSync(path.join(installer, 'package-references.mjs'), `${recorder}
export async function refreshPackageReferences(options) {
  record({step: 'refresh', options});
  ${refreshFails ? "throw Error('stub refresh failed');" : "return {provenance: {revision: 'stub-rev'}};"}
}
`);

  const result = spawnSync(copied, args, {cwd, encoding: 'utf8'});
  assert.ifError(result.error);
  const calls = fs.existsSync(record)
    ? fs.readFileSync(record, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
    : [];
  return {root, result, calls};
}

test('updater refreshes the manifest before updating references for its own repository', t => {
  const {root, result, calls} = runUpdater(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Updated superpowers references (stub-rev)\n');
  assert.deepEqual(calls, [
    {step: 'manifest', args: []},
    {step: 'refresh', options: {packageRoot: root}},
  ]);
});

test('updater propagates a manifest failure without refreshing references', t => {
  const {result, calls} = runUpdater(t, {manifestStatus: 7});
  assert.equal(result.status, 7, result.stderr);
  assert.deepEqual(calls, [{step: 'manifest', args: []}]);
});

test('updater reports a reference refresh failure', t => {
  const {result} = runUpdater(t, {refreshFails: true});
  assert.ok(result.status > 0);
  assert.match(result.stderr, /stub refresh failed/);
});

test('updater rejects arguments before running any maintenance', t => {
  const {result, calls} = runUpdater(t, {args: ['unexpected argument']});
  assert.equal(result.status, 2, result.stderr);
  assert.equal(result.stderr, 'usage: scripts/update-superpowers.sh (takes no arguments)\n');
  assert.deepEqual(calls, []);
});

test('repository ships a single executable updater entry point', () => {
  assert.ok(fs.existsSync(updater), 'repository updater is missing');
  const stat = fs.lstatSync(updater);
  assert.ok(stat.isFile(), 'updater must be a regular file');
  assert.equal(stat.mode & 0o777, 0o755);
  assert.doesNotMatch(fs.readFileSync(updater, 'utf8'), /\b(?:git|curl|wget|fetch|clone)\b/);
  assert.doesNotMatch(fs.readFileSync(path.join(sourceRoot, '.gitignore'), 'utf8'), /update-superpowers/);
  assert.equal(fs.existsSync(path.join(sourceRoot, 'scripts/update-superpowers-local.sh')), false);
  assert.equal(fs.existsSync(path.join(sourceRoot, 'scripts/update-superpowers.mjs')), false);
});
