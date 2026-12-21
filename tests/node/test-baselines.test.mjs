import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const fixtures = path.join(root, 'tests/node/fixtures');

function run(script, ...args) {
  const result = spawnSync(process.execPath, [path.join(fixtures, script), ...args], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

function copy(t, source) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-baseline-test-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const original = fs.readFileSync(source);
  const file = path.join(directory, path.basename(source));
  fs.writeFileSync(file, original);
  return {file, original, data: JSON.parse(original)};
}

function write(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

test('rule pin CLI reports missing pins', t => {
  const check = run('rule-pins.mjs', 'check');
  assert.equal(check.status, 0, check.stderr);
  const {file, data} = copy(t, path.join(fixtures, 'rule-pins.json'));
  const rule = data.rules[0];
  rule.text = 'absent synthetic text';
  write(file, data);
  const missing = run('rule-pins.mjs', 'check', '--fixture', file);
  assert.equal(missing.status, 1, missing.stderr);
  assert.equal(missing.stdout, rule.platforms.map(platform => `${rule.id}/${platform}\n`).join(''));
});

test('rule pin CLI sets one text and prints the next id', t => {
  const {file, original, data} = copy(t, path.join(fixtures, 'rule-pins.json'));
  const {id, text} = data.rules[0];
  const replacement = 'synthetic replacement';
  const set = run('rule-pins.mjs', 'set', id, replacement, '--fixture', file);
  assert.equal(set.status, 0, set.stderr);
  data.rules[0].text = replacement;
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), data);

  const restore = run('rule-pins.mjs', 'set', id, text, '--fixture', file);
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(fs.readFileSync(file), original);

  const unknown = run('rule-pins.mjs', 'set', 'RP-9999', 'x', '--fixture', file);
  assert.equal(unknown.status, 1, unknown.stderr);
  assert.deepEqual(fs.readFileSync(file), original);

  const next = run('rule-pins.mjs', 'next-id', '--fixture', file);
  assert.equal(next.status, 0, next.stderr);
  const largest = Math.max(...data.rules.map(rule => Number(rule.id.slice(3))));
  assert.equal(next.stdout, `RP-${largest + 1}\n`);
});

test('rendering baseline CLI detects drift', t => {
  const diff = run('rendering-baseline.mjs', '--diff');
  assert.equal(diff.status, 0, diff.stderr);
  const {file, original, data} = copy(t, path.join(fixtures, 'rendering-baseline.json'));
  data.digests['codex:en:false'] = '0';
  write(file, data);
  const drift = run('rendering-baseline.mjs', '--diff', '--fixture', file);
  assert.equal(drift.status, 1, drift.stderr);
  assert.match(drift.stdout, /codex:en:false/);
  const regenerate = run('rendering-baseline.mjs', '--write', '--fixture', file);
  assert.equal(regenerate.status, 0, regenerate.stderr);
  assert.deepEqual(fs.readFileSync(file), original);
});

test('profile byte report enforces the two percent limit', t => {
  const source = path.join(root, 'lib/prompts/agent-fragments.json');
  const report = run('rendering-baseline.mjs', '--profile-bytes', source);
  assert.equal(report.status, 0, report.stderr);
  assert.equal(report.stdout.trimEnd().split('\n').length, 24);
  const {file, data} = copy(t, source);
  data.fragments.find(fragment => fragment.id === 'tester.verification-steps').text = 'x';
  write(file, data);
  const shortened = run('rendering-baseline.mjs', '--profile-bytes', file);
  assert.equal(shortened.status, 1, shortened.stderr);
});

test('installed layout diff exits 1 on drift', t => {
  const {file, data} = copy(t, path.join(fixtures, 'installed-layout-golden.json'));
  const combination = data.combinations['claude/omit/en'];
  combination[Object.keys(combination)[0]] = '0';
  write(file, data);
  const drift = run('installed-layout.mjs', '--diff', '--golden', file);
  assert.equal(drift.status, 1, drift.stderr);
  assert.match(drift.stdout, /^~ claude\/omit\/en /m);
});
