import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as library from '../../lib/safe-fs/native.mjs';
import * as runtime from '../../lib/runtime/host-native.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const windows = process.platform === 'win32';
const { O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_NONBLOCK, O_DIRECTORY } = fs.constants;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-no-follow-'));
  t.after(() => removeTree(root));
  const native = windows ? library.loadNative({ artifactDirectory: 'build/native' }) : undefined;
  return { root, filename: path.join(root, 'file'), options: { native } };
}

test('runtime: win32 directory open delegates to openRoot and transfers fd ownership', t => {
  const { filename } = fixture(t);
  fs.writeFileSync(filename, '');
  const directory = 'C:\\parent\\child';
  const calls = [];
  const options = { platform: 'win32', native: {
    openRoot(name) {
      calls.push(name);
      return fs.openSync(filename, 'r');
    },
  } };
  const fd = runtime.openDirectoryNoFollowSync(directory, options);
  try {
    assert.deepEqual(calls, [directory]);
    assert.ok(fs.fstatSync(fd).isFile());
  } finally {
    fs.closeSync(fd);
  }
});

test('runtime: win32 syncDirectory flushes through native sync and closes the fd', t => {
  const { filename } = fixture(t);
  fs.writeFileSync(filename, '');
  const calls = [];
  let opened;
  const native = {
    openRoot(name) { calls.push(['open', name]); return opened = fs.openSync(filename, 'r'); },
    sync(fd) { calls.push(['sync', fd === opened]); return 0; },
  };
  return runtime.syncDirectory('C:\\parent\\child', { platform: 'win32', native }).then(() => {
    assert.deepEqual(calls, [['open', 'C:\\parent\\child'], ['sync', true]]);
    assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
  });
});

test('runtime: win32 syncDirectory reports a native sync error and still closes the fd', async t => {
  const { filename } = fixture(t);
  fs.writeFileSync(filename, '');
  let opened;
  const native = {
    openRoot() { return opened = fs.openSync(filename, 'r'); },
    sync() { throw Object.assign(new Error('flush failed'), { code: 'EIO' }); },
  };
  await assert.rejects(runtime.syncDirectory('C:\\parent', { platform: 'win32', native }), { code: 'EIO' });
  assert.throws(() => fs.fstatSync(opened), { code: 'EBADF' });
});

test('runtime: POSIX syncDirectory flushes a real directory', {skip: windows}, async t => {
  const { root } = fixture(t);
  await runtime.syncDirectory(root);
  await assert.rejects(runtime.syncDirectory(path.join(root, 'missing')), { code: 'ENOENT' });
});

test('runtime: POSIX directory open rejects a symlink and a regular file', {skip: windows}, t => {
  const { root, filename } = fixture(t);
  const link = path.join(root, 'link');
  fs.symlinkSync(root, link, 'dir');
  fs.writeFileSync(filename, 'file');
  assert.throws(() => runtime.openDirectoryNoFollowSync(link),
    error => ['ELOOP', 'ENOTDIR'].includes(error.code));
  assert.throws(() => runtime.openDirectoryNoFollowSync(filename), { code: 'ENOTDIR' });
  const { dev, ino } = fs.statSync(root, { bigint: true });
  assert.deepEqual(runtime.directoryIdentity(root), { dev, ino });
});

test('runtime: win32 directory identity closes the fd if fstat fails', t => {
  const { filename } = fixture(t);
  fs.writeFileSync(filename, '');
  let fd;
  const failure = new Error('fstat failed');
  const options = { platform: 'win32', native: {
    openRoot() { return fd = fs.openSync(filename, 'r'); },
    fstat(openFd) {
      assert.equal(openFd, fd);
      throw failure;
    },
  } };
  assert.throws(() => runtime.directoryIdentity('C:\\directory', options), error => error === failure);
  assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
});

for (const [name, api] of [['lib', library], ['runtime', runtime]]) {
  test(`${name}: refuses a symlink leaf with ELOOP`, t => {
    const { root, filename, options } = fixture(t);
    fs.writeFileSync(filename, 'value');
    const link = path.join(root, 'link');
    fs.symlinkSync(filename, link, 'file');
    assert.throws(() => api.openNoFollowSync(link, O_RDONLY, undefined, options), { code: 'ELOOP' });
  });

  test(`${name}: opens regular files for read and write`, t => {
    const { filename, options } = fixture(t);
    const fd = api.openNoFollowSync(filename, O_RDWR | O_CREAT, 0o600, options);
    try {
      assert.equal(fs.writeSync(fd, Buffer.from('value'), 0, 5, 0), 5);
      const buffer = Buffer.alloc(5);
      assert.equal(fs.readSync(fd, buffer, 0, 5, 0), 5);
      assert.equal(buffer.toString(), 'value');
    } finally {
      fs.closeSync(fd);
    }
  });

  test(`${name}: O_CREAT|O_EXCL fails with EEXIST and does not truncate`, t => {
    const { filename, options } = fixture(t);
    fs.writeFileSync(filename, 'value');
    assert.throws(() => api.openNoFollowSync(filename, O_RDWR | O_CREAT | O_EXCL, 0o600, options),
      { code: 'EEXIST' });
    assert.equal(fs.readFileSync(filename, 'utf8'), 'value');
  });

  if (!windows) {
    test(`${name}: async openNoFollow returns a FileHandle on POSIX`, async t => {
      const { filename } = fixture(t);
      fs.writeFileSync(filename, 'value');
      const handle = await api.openNoFollow(filename, O_RDONLY);
      try {
        assert.equal(typeof handle.readFile, 'function');
        assert.equal(handle.constructor.name, 'FileHandle');
      } finally {
        await handle.close();
      }
    });
  }

  test(`${name}: win32 async openNoFollow returns an FdHandle`, { skip: process.platform !== 'win32' }, async t => {
    const { filename, options } = fixture(t);
    const handle = await api.openNoFollow(filename, O_RDWR | O_CREAT, 0o600, options);
    const fd = handle.fd;
    try {
      assert.ok(handle instanceof api.FdHandle);
      assert.deepEqual(await handle.write(Buffer.from('alue'), 0, 4, 1), {
        bytesWritten: 4, buffer: Buffer.from('alue'),
      });
      assert.deepEqual(await handle.write('v', 0, 'utf8'), { bytesWritten: 1, buffer: 'v' });
      await handle.writeFile('value', 'utf8');
      await handle.sync();
      assert.deepEqual(await handle.stat(), fs.fstatSync(fd));
      assert.deepEqual(await handle.stat({ bigint: true }), fs.fstatSync(fd, { bigint: true }));
      const buffer = Buffer.alloc(3);
      assert.deepEqual(await handle.read(buffer, 0, 3, 1), { bytesRead: 3, buffer });
      assert.equal(buffer.toString(), 'alu');
      const chunks = [];
      for await (const chunk of handle.createReadStream({ start: 0, autoClose: false })) chunks.push(chunk);
      assert.equal(Buffer.concat(chunks).toString(), 'value');
      assert.throws(() => handle.truncate(), TypeError);
    } finally {
      await handle.close();
    }
    assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
    const reader = await api.openNoFollow(filename, O_RDONLY, undefined, options);
    try {
      assert.deepEqual(await reader.readFile(), Buffer.from('value'));
    } finally {
      await reader.close();
    }
    const encodedReader = await api.openNoFollow(filename, O_RDONLY, undefined, options);
    try {
      assert.equal(await encodedReader.readFile('utf8'), 'value');
    } finally {
      await encodedReader.close();
    }
  });

  test(`${name}: fstatIdentity returns bigint dev and ino`, t => {
    const { filename, options } = fixture(t);
    fs.writeFileSync(filename, 'value');
    const fd = fs.openSync(filename, 'r');
    try {
      const stat = api.fstatIdentity(fd, options);
      assert.equal(typeof stat.dev, 'bigint');
      assert.equal(typeof stat.ino, 'bigint');
      assert.deepEqual(stat, windows ? options.native.fstat(fd) : fs.fstatSync(fd, { bigint: true }));
    } finally {
      fs.closeSync(fd);
    }
  });

  test(`${name}: win32 refuses junction leaves and parents with ELOOP`, { skip: process.platform !== 'win32' }, t => {
    const { root, options } = fixture(t);
    const target = path.join(root, 'target');
    const junction = path.join(root, 'junction');
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'file'), 'value');
    fs.symlinkSync(target, junction, 'junction');
    for (const filename of [junction, path.join(junction, 'file')]) {
      assert.throws(() => api.openNoFollowSync(filename, O_RDONLY, undefined, options), { code: 'ELOOP' });
    }
  });

  test(`${name}: win32 ignores O_NONBLOCK and O_DIRECTORY`, { skip: process.platform !== 'win32' }, t => {
    const { filename, options } = fixture(t);
    fs.writeFileSync(filename, 'value');
    const fd = api.openNoFollowSync(filename, O_RDONLY | O_NONBLOCK | O_DIRECTORY, undefined, options);
    try {
      assert.equal(fs.readFileSync(fd, 'utf8'), 'value');
    } finally {
      fs.closeSync(fd);
    }
  });

  test(`${name}: win32 rejects UNC paths before native open`, { skip: process.platform !== 'win32' }, () => {
    const options = {
      get native() { assert.fail('UNC path reached native open'); },
    };
    assert.throws(() => api.openNoFollowSync(String.raw`\\server\share\file`, O_RDONLY, undefined, options),
      { code: 'ARC_UNSAFE_HOST_PATH' });
  });
}

test('lock no longer weakens O_NOFOLLOW', () => {
  const source = fs.readFileSync(new URL('../../lib/management/lock.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /O_NOFOLLOW/);
});

test('O_NOFOLLOW is used only inside the C2 modules', () => {
  const root = new URL('../../', import.meta.url);
  const allowed = new Set(['lib/safe-fs/native.mjs', 'src/runtime/host-native.mts']);
  const outsideC2 = [];
  const weakened = [];
  function scan(directory) {
    for (const entry of fs.readdirSync(new URL(directory + '/', root), {withFileTypes: true})) {
      const relative = directory + '/' + entry.name;
      if (relative === 'lib/runtime') continue;
      if (entry.isDirectory()) scan(relative);
      if (!entry.isFile() || !/\.(?:mjs|mts)$/.test(entry.name)) continue;
      const source = fs.readFileSync(new URL(relative, root), 'utf8');
      if (/O_NOFOLLOW/.test(source) && !allowed.has(relative)) outsideC2.push(relative);
      if (/O_NOFOLLOW\s*\?\?\s*0/.test(source)) weakened.push(relative);
    }
  }
  scan('lib');
  scan('src');
  assert.deepEqual({outsideC2: outsideC2.sort(), weakened: weakened.sort()}, {outsideC2: [], weakened: []});
});

test('runtime readFile call sites open without following links', async t => {
  const {createRoutingFixture} = await import('./role-fixtures.mjs');
  const {prepareCooperativeAssignmentFixture} = await import('./fixtures/cooperative-assignment.mjs');
  const {prepareRoleDispatch} = await import('../../lib/runtime/role-routing.mjs');
  const {createHash} = await import('node:crypto');
  const {execFileSync} = await import('node:child_process');
  const fixture = await createRoutingFixture(t);
  await fixture.cli('claude', {version: '2.1.322 (Claude Code)'});
  await fixture.cli('codex', {version: 'codex-cli 0.167.0'});
  const git = (...args) => execFileSync('git', args, {cwd: fixture.cwd, encoding: 'utf8'}).trim();
  const documents = ['design', 'plan'].map(kind => {
    const filename = kind + '.md';
    const bytes = '# ' + kind + '\n';
    fs.writeFileSync(path.join(fixture.cwd, filename), bytes);
    return {kind, path: filename, approvedSha256: 'sha256:' + createHash('sha256').update(bytes).digest('hex')};
  });
  git('add', '--', 'design.md', 'plan.md');
  git('commit', '-qm', 'Add routing documents');
  const context = fixture.context();
  const assignment = {
    role: 'arc_implementer', requestId: 'state-link', taskId: 'T1', uiSurfaces: ['none'],
    allowedPaths: ['src/file.js'], planRef: {depth: 'Planned', approvalRef: 'fixture:approval', documents},
  };
  await prepareCooperativeAssignmentFixture({cwd: fixture.cwd, workflowId: context.workflowId, assignment, commit: git('rev-parse', 'HEAD')});
  const state = path.join(fixture.cwd, '.git', 'arc', 'workflows', context.workflowId, 'state.json');
  const target = state + '.fixture';
  const dispatch = () => prepareRoleDispatch({context, assignment, expectedRevision: fixture.revision});
  if (windows) {
    // A junction needs no privilege: a linked parent directory must be refused like a linked leaf.
    const directory = path.dirname(state), moved = directory + '.moved';
    fs.renameSync(directory, moved);
    fs.symlinkSync(moved, directory, 'junction');
    const refusedJunction = await dispatch();
    assert.equal(refusedJunction.decision, 'hold', JSON.stringify(refusedJunction.reasons));
    assert.deepEqual(refusedJunction.reasons.map(reason => reason.code), ['cooperative_assignment_missing'], `junction parent ${directory}`);
    fs.rmdirSync(directory);
    fs.renameSync(moved, directory);
  }
  fs.renameSync(state, target);
  try {
    fs.symlinkSync(target, state, 'file');
  } catch (error) {
    fs.renameSync(target, state);
    if (windows && (error.code === 'EPERM' || error.code === 'EACCES')) return t.skip(`a file symlink needs the symlink privilege on Windows: ${error.code}`);
    throw error;
  }
  const refused = await dispatch();
  assert.equal(refused.decision, 'hold');
  assert.deepEqual(refused.reasons.map(reason => reason.code), ['cooperative_assignment_missing']);
  fs.unlinkSync(state);
  fs.renameSync(target, state);
  const accepted = await dispatch();
  assert.equal(accepted.decision, 'allow');
});
