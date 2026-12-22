import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as library from '../../lib/safe-fs/native.mjs';
import * as runtime from '../../lib/runtime/host-native.mjs';

const windows = process.platform === 'win32';
const { O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_NONBLOCK, O_DIRECTORY } = fs.constants;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-no-follow-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const native = windows ? library.loadNative({ artifactDirectory: 'build/native' }) : undefined;
  return { root, filename: path.join(root, 'file'), options: { native } };
}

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
