import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nativeInputDigest} from '../../scripts/native-input-digest.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const script = fileURLToPath(new URL('../../scripts/check-prebuilds.mjs', import.meta.url));
const code = ['native/binding.c', 'native/binding_win.c', 'native/launcher_win.c', 'native/sandbox_linux.c', 'native/binding.gyp', 'scripts/build-native.mjs', 'scripts/native-input-digest.mjs'];
const tuples = ['darwin-arm64', 'darwin-x64', 'linux-arm64-gnu', 'linux-x64-gnu', 'win32-x64'];
const guidance = 'Rebuild all 5 tuples with the "Native installer prebuilds" workflow and commit them together.';

function editJson(root, name, edit) {
  const file = path.join(root, name);
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  edit(value);
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

const editIndex = (root, edit) => editJson(root, 'prebuilds/index.json', index => edit(index.artifacts));
const editLock = (root, edit) => editJson(root, 'package-lock.json', edit);

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-check-prebuilds-'));
  t.after(() => removeTree(root));
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  for (const name of code) write(name, `${name}\n`);
  write('package-lock.json', JSON.stringify({
    version: '1.0.0',
    packages: {'': {version: '1.0.0'}, 'node_modules/node-gyp': {version: '1.0.0'}, 'node_modules/other': {version: '1.0.0'}},
  }));
  const digest = nativeInputDigest(root);
  write('prebuilds/index.json', JSON.stringify({artifacts: Object.fromEntries(tuples.map(name => [name, {nativeInputDigest: digest}]))}));
  return root;
}

const check = root => spawnSync(process.execPath, [script, '--root', root], {encoding: 'utf8'});

function rejected(root, ...lines) {
  const result = check(root);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, '');
  for (const line of lines) assert.ok(result.stderr.includes(line), result.stderr);
  assert.equal(result.stderr.split(guidance).length - 1, 1, result.stderr);
}

function passes(root) {
  const result = check(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Prebuilds match the native inputs (5 tuples)\n');
  assert.equal(result.stderr, '');
}

test('matching prebuilds pass', t => passes(fixture(t)));

test('an ARC version bump alone passes', t => {
  const root = fixture(t);
  editLock(root, lock => { lock.version = '999.0.0'; lock.packages[''].version = '999.0.0'; });
  passes(root);
});

test('one stale record is named', t => {
  const root = fixture(t);
  editIndex(root, records => { records['win32-x64'].nativeInputDigest = 'stale'; });
  rejected(root, 'Stale prebuilds: win32-x64\n');
});

test('a node-gyp change makes every tuple stale', t => {
  const root = fixture(t);
  editLock(root, lock => { lock.packages['node_modules/node-gyp'].version = '2.0.0'; });
  rejected(root, 'Stale prebuilds: darwin-arm64, darwin-x64, linux-arm64-gnu, linux-x64-gnu, win32-x64\n');
});

test('a record without a digest is stale', t => {
  const root = fixture(t);
  editIndex(root, records => { records['linux-x64-gnu'] = {}; records['darwin-x64'] = null; });
  rejected(root, 'Stale prebuilds: darwin-x64, linux-x64-gnu\n');
});

test('an extra record is compared too', t => {
  const root = fixture(t);
  editIndex(root, records => { records['freebsd-x64'] = {nativeInputDigest: 'stale'}; });
  rejected(root, 'Stale prebuilds: freebsd-x64\n');
});

test('missing and stale records are both reported', t => {
  const root = fixture(t);
  editIndex(root, records => { delete records['darwin-arm64']; records['win32-x64'].nativeInputDigest = 'stale'; });
  rejected(root, 'Stale prebuilds: win32-x64\n', 'Missing prebuild records: darwin-arm64\n');
});

test('unreadable inputs name the file and the cause', t => {
  const index = 'prebuilds/index.json';
  for (const [label, expected, damage] of [
    ['no index', `Cannot read ${index}: `, root => fs.rmSync(path.join(root, index))],
    ['broken index', `Cannot read ${index}: `, root => fs.writeFileSync(path.join(root, index), '{broken')],
    ['artifacts array', `Cannot read ${index}: `, root => editJson(root, index, value => { value.artifacts = []; })],
    ['no native source', 'Cannot read native/binding.c: ', root => fs.rmSync(path.join(root, 'native/binding.c'))],
    ['no node-gyp entry', 'Cannot read package-lock.json: ', root => editLock(root, lock => { delete lock.packages['node_modules/node-gyp']; })],
  ]) {
    const root = fixture(t);
    damage(root);
    const result = check(root);
    assert.equal(result.status, 1, label);
    assert.equal(result.stdout, '', label);
    assert.ok(result.stderr.includes(expected), `${label}: ${result.stderr}`);
    assert.ok(!result.stderr.includes(guidance), label);
  }
});
