import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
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
  const binary = (tuple, file) => {
    const text = `${tuple}/${file}\n`;
    write(`prebuilds/${tuple}/${file}`, text);
    return createHash('sha256').update(text).digest('hex');
  };
  const record = tuple => {
    const value = {nativeInputDigest: digest, sha256: binary(tuple, 'arc_safe_fs.node')};
    const [name, file] = tuple === 'win32-x64' ? ['arc-launcher', 'arc-launcher.exe'] : tuple.startsWith('linux-') ? ['arc-sandbox', 'arc-sandbox'] : [];
    if (name) value.executables = {[name]: {file, sha256: binary(tuple, file)}};
    return value;
  };
  write('prebuilds/index.json', JSON.stringify({artifacts: Object.fromEntries(tuples.map(name => [name, record(name)]))}));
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

const mismatch = (...files) => `Mismatched prebuild files: ${files.join(', ')}\n`;
const binaryFile = (root, name) => path.join(root, 'prebuilds', name);

test('changed binaries are named in sorted order', t => {
  const root = fixture(t);
  const changed = ['win32-x64/arc-launcher.exe', 'linux-x64-gnu/arc-sandbox', 'darwin-arm64/arc_safe_fs.node'];
  for (const name of changed) fs.appendFileSync(binaryFile(root, name), 'changed');
  rejected(root, mismatch(...changed.toSorted()));
});

test('absent and unreadable binaries are mismatched', t => {
  const root = fixture(t);
  fs.rmSync(binaryFile(root, 'darwin-x64/arc_safe_fs.node'));
  fs.rmSync(binaryFile(root, 'linux-arm64-gnu/arc-sandbox'));
  fs.mkdirSync(binaryFile(root, 'linux-arm64-gnu/arc-sandbox'));
  rejected(root, mismatch('darwin-x64/arc_safe_fs.node', 'linux-arm64-gnu/arc-sandbox'));
});

test('records without a hash are mismatched', t => {
  const root = fixture(t);
  editIndex(root, records => {
    delete records['darwin-arm64'].sha256;
    delete records['win32-x64'].executables['arc-launcher'].sha256;
  });
  rejected(root, mismatch('darwin-arm64/arc_safe_fs.node', 'win32-x64/arc-launcher.exe'));
});

test('required executable records must exist', t => {
  const root = fixture(t);
  editIndex(root, records => {
    delete records['win32-x64'].executables;
    delete records['linux-arm64-gnu'].executables;
    records['linux-x64-gnu'].executables = {};
  });
  rejected(root, mismatch('linux-arm64-gnu/arc-sandbox', 'linux-x64-gnu/arc-sandbox', 'win32-x64/arc-launcher.exe'));
});

test('malformed executables are mismatched without crashing', t => {
  const root = fixture(t);
  editIndex(root, records => {
    records['darwin-arm64'].executables = null;
    records['darwin-x64'].executables = [];
    records['linux-arm64-gnu'].executables['arc-sandbox'] = null;
    records['linux-x64-gnu'].executables['arc-sandbox'].file = 7;
  });
  rejected(root, mismatch('darwin-arm64/executables', 'darwin-x64/executables', 'linux-arm64-gnu/arc-sandbox', 'linux-x64-gnu/arc-sandbox'));
});

test('a file that is not a plain name is not read', t => {
  for (const file of ['../win32-x64/arc-launcher.exe', '..\\win32-x64\\arc-launcher.exe', '..', '.', '']) {
    const root = fixture(t);
    editIndex(root, records => {
      const {sha256} = records['win32-x64'].executables['arc-launcher'];
      records['darwin-arm64'].executables = {helper: {file, sha256}};
    });
    rejected(root, mismatch('darwin-arm64/helper'));
  }
});

test('hashes of an extra record are compared too', t => {
  const root = fixture(t);
  editIndex(root, records => { records['freebsd-x64'] = {...records['darwin-x64']}; });
  rejected(root, mismatch('freebsd-x64/arc_safe_fs.node'));
});

test('stale, missing and mismatched prebuilds are all reported', t => {
  const root = fixture(t);
  editIndex(root, records => { delete records['linux-x64-gnu']; records['win32-x64'].nativeInputDigest = 'stale'; });
  fs.appendFileSync(binaryFile(root, 'darwin-x64/arc_safe_fs.node'), 'changed');
  rejected(root, 'Stale prebuilds: win32-x64\n', 'Missing prebuild records: linux-x64-gnu\n', mismatch('darwin-x64/arc_safe_fs.node'));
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
