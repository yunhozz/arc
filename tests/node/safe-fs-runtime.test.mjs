import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { acquireRoleRoutingLock } from '../../lib/runtime/role-routing.mjs';
import { supportedTuple } from '../../lib/runtime/host-native.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const windows = { skip: process.platform !== 'win32' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-runtime-native-'));
  t.after(() => removeTree(root));
  return root;
}

test('win32 package runtime acquires and releases the routing lock twice', windows, async t => {
  const root = fixture(t);
  const lock = path.join(root, 'arc-role-platform-routing.lock');
  for (let attempt = 0; attempt < 2; attempt++) {
    const release = await acquireRoleRoutingLock(root);
    try {
      assert.equal(fs.existsSync(lock), true);
    } finally {
      assert.equal(await release(), true);
    }
    assert.equal(fs.existsSync(lock), false);
  }
});

for (const layout of ['package', 'core']) {
  test(`default runtime native loader reads the ${layout} deployment`, t => {
    const root = fixture(t);
    const packaged = layout === 'package';
    const directory = packaged ? path.join(root, 'lib', 'runtime') : root;
    const nativeDirectory = path.join(root, packaged ? 'prebuilds' : 'native');
    fs.mkdirSync(directory, { recursive: true });
    if (packaged) fs.writeFileSync(path.join(root, 'package.json'), '{}');
    for (const name of ['host-native.mjs', 'host-path.mjs']) {
      fs.copyFileSync(new URL('../../lib/runtime/' + name, import.meta.url), path.join(directory, name));
    }
    const tuple = supportedTuple();
    const artifactRoot = fileURLToPath(new URL(process.platform === 'win32' ? '../../prebuilds/' : '../../build/native/', import.meta.url));
    fs.mkdirSync(nativeDirectory);
    fs.cpSync(path.join(artifactRoot, tuple), path.join(nativeDirectory, tuple), { recursive: true });
    const { artifacts } = JSON.parse(fs.readFileSync(path.join(artifactRoot, 'index.json'), 'utf8'));
    fs.writeFileSync(path.join(nativeDirectory, 'index.json'), JSON.stringify({
      artifacts: { [tuple]: artifacts[tuple] },
    }));
    const filename = path.join(root, 'file.txt');
    fs.writeFileSync(filename, 'runtime content');

    // The child releases the loaded DLL before the fixture removes its copy.
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import fs from 'node:fs';
      import { pathToFileURL } from 'node:url';
      const api = await import(pathToFileURL(process.argv[1]));
      assert.equal(typeof api.loadRuntimeNative().openRoot, 'function');
      assert.equal(api.loadRuntimeNative(), api.loadRuntimeNative());
      const handle = await api.openNoFollow(process.argv[2], fs.constants.O_RDONLY);
      try {
        assert.equal(await handle.readFile('utf8'), 'runtime content');
      } finally {
        await handle.close();
      }
    `, path.join(directory, 'host-native.mjs'), filename], { encoding: 'utf8' });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  });
}
