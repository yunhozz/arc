import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {nativeInputDigest} from '../../scripts/native-input-digest.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const source = fileURLToPath(new URL('../../', import.meta.url));
const code = ['native/binding.c', 'native/binding_win.c', 'native/launcher_win.c', 'native/sandbox_linux.c', 'native/binding.gyp', 'scripts/build-native.mjs', 'scripts/native-input-digest.mjs'];

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-native-digest-'));
  t.after(() => removeTree(root));
  for (const name of [...code, 'package-lock.json']) {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.copyFileSync(path.join(source, name), path.join(root, name));
  }
  return root;
}

function editLock(root, edit) {
  const file = path.join(root, 'package-lock.json');
  const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
  edit(lock);
  fs.writeFileSync(file, JSON.stringify(lock, null, 2) + '\n');
}

test('the ARC version does not change the native input digest', t => {
  const root = fixture(t);
  const before = nativeInputDigest(root);
  editLock(root, lock => { lock.version = '999.0.0'; lock.packages[''].version = '999.0.0'; });
  assert.equal(nativeInputDigest(root), before);
});

test('the node-gyp version or integrity changes the native input digest', t => {
  for (const field of ['version', 'integrity']) {
    const root = fixture(t);
    const before = nativeInputDigest(root);
    editLock(root, lock => {
      const entry = lock.packages['node_modules/node-gyp'];
      assert.equal(typeof entry[field], 'string');
      entry[field] += '-changed';
    });
    assert.notEqual(nativeInputDigest(root), before, field);
  }
});

test('each native source and build script changes the native input digest', t => {
  for (const name of code) {
    const root = fixture(t);
    const before = nativeInputDigest(root);
    fs.appendFileSync(path.join(root, name), '\n');
    assert.notEqual(nativeInputDigest(root), before, name);
  }
});

test('other packages do not change the native input digest', t => {
  const root = fixture(t);
  const before = nativeInputDigest(root);
  editLock(root, lock => {
    lock.packages['node_modules/esbuild'].version = '999.0.0';
    lock.packages['node_modules/arc-unrelated'] = {version: '1.0.0'};
    lock.packages[''].devDependencies.esbuild = '999.0.0';
  });
  assert.equal(nativeInputDigest(root), before);
});

test('a lock without node-gyp or with broken JSON names package-lock.json', t => {
  const root = fixture(t);
  editLock(root, lock => { delete lock.packages['node_modules/node-gyp']; });
  assert.throws(() => nativeInputDigest(root), /package-lock\.json: .*node_modules\/node-gyp/);
  fs.writeFileSync(path.join(root, 'package-lock.json'), '{broken');
  assert.throws(() => nativeInputDigest(root), /Cannot read package-lock\.json: /);
});
