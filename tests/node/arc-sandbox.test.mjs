import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';

const binary = process.env.ARC_SANDBOX_BIN;
const options = { skip: process.platform === 'linux' && binary ? false : 'linux arc-sandbox binary required' };
// python3 and /bin/sh resolve inside /usr, so every sandboxed helper uses /usr as the exec root.
const env = { ...process.env, PATH: '/usr/bin:/bin' };

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'arc-sandbox-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'dd');
  fs.mkdirSync(dataDir);
  return { root, dataDir };
}

const run = args => spawnSync(binary, args, { encoding: 'utf8', env, timeout: 30000 });
const sandboxed = (dataDir, script) => ['--exec-root', '/usr', '--data-dir', dataDir, '--',
  '/bin/sh', '-c', 'exec python3 -I -S -c "$0"', script];

// Every probe records 0 on success or the errno of the failed call.
const prelude = `
import ctypes, json, socket
result = {}
def probe(name, call):
    try:
        value = call()
    except OSError as error:
        result[name] = error.errno
        return
    result[name] = 0
    for item in value if isinstance(value, tuple) else (value,):
        if hasattr(item, 'close'):
            item.close()
`;

function probe(dataDir, body) {
  const child = run(sandboxed(dataDir, `${prelude}${body}\nprint(json.dumps(result))`));
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

function abi() {
  const child = run(['--check']);
  assert.equal(child.status, 0, child.stderr);
  const match = /^landlock-abi (\d+)\n$/.exec(child.stdout);
  assert.ok(match, child.stdout);
  return Number(match[1]);
}

test('check reports landlock abi >= 3', options, () => {
  assert.ok(abi() >= 3);
});

test('print-rules matches the T1 mask table', options, t => {
  const { dataDir } = fixture(t);
  const child = run(['--print-rules', '--exec-root', '/usr', '--data-dir', dataDir]);
  assert.equal(child.status, 0, child.stderr);
  const listed = [
    ['0xd', '/usr'], ['0x73be', dataDir],
    [abi() >= 5 ? '0x800c' : '0xc', '/dev'], ['0x2', '/dev/null'],
    ...['/lib', '/lib64', '/usr/lib', '/usr/lib64', '/usr/local/lib'].map(name => ['0xd', name]),
    ...['/proc', '/sys/devices/system/cpu', '/etc/fonts', '/usr/share/fonts', '/usr/share/fontconfig',
      '/usr/share/glib-2.0/schemas'].map(name => ['0xc', name]),
    ...['/etc/ld.so.cache', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf', '/etc/localtime']
      .map(name => ['0x4', name]),
  ];
  // One row per listed path that exists, in this order, spelled as the realpath that received the rule.
  const expected = listed.filter(([, name]) => fs.existsSync(name))
    .map(([mask, name]) => `${mask} ${fs.realpathSync(name)}`);
  const rows = child.stdout.trimEnd().split('\n');
  assert.deepEqual(rows, expected);
  for (const row of rows) {
    const [mask, name] = row.split(' ');
    assert.equal(Boolean(Number(mask) & 0x200), name === dataDir, row);
  }
});

test('socket rules', options, t => {
  const { dataDir } = fixture(t);
  const result = probe(dataDir, `
S, D, R, Q = socket.SOCK_STREAM, socket.SOCK_DGRAM, socket.SOCK_RAW, socket.SOCK_SEQPACKET
probe('inetStream', lambda: socket.socket(socket.AF_INET, S))
probe('inetDgram', lambda: socket.socket(socket.AF_INET, D))
probe('inet6', lambda: socket.socket(socket.AF_INET6, S))
probe('vsock', lambda: socket.socket(40, S))
probe('unixDgram', lambda: socket.socket(socket.AF_UNIX, D))
probe('unixDgramNonblock', lambda: socket.socket(socket.AF_UNIX, D | socket.SOCK_NONBLOCK))
probe('netlinkAudit', lambda: socket.socket(socket.AF_NETLINK, R, 9))
probe('inetPair', lambda: socket.socketpair(socket.AF_INET, S))
probe('unixStream', lambda: socket.socket(socket.AF_UNIX, S))
probe('unixSeqpacket', lambda: socket.socket(socket.AF_UNIX, Q))
probe('netlinkRoute', lambda: socket.socket(socket.AF_NETLINK, R, 0))
probe('unixPair', lambda: socket.socketpair(socket.AF_UNIX, S))
probe('unixPairSeqpacket', lambda: socket.socketpair(socket.AF_UNIX, Q))
probe('unixPairDgram', lambda: socket.socketpair(socket.AF_UNIX, D))
probe('unixPairDgramNonblock', lambda: socket.socketpair(socket.AF_UNIX, D | socket.SOCK_NONBLOCK))
probe('unixPairRaw', lambda: socket.socketpair(socket.AF_UNIX, R))
`);
  assert.deepEqual(result, {
    inetStream: 13, inetDgram: 13, inet6: 13, vsock: 13, unixDgram: 13, unixDgramNonblock: 13,
    netlinkAudit: 13, inetPair: 13, unixStream: 0, unixSeqpacket: 0, netlinkRoute: 0, unixPair: 0,
    unixPairSeqpacket: 0, unixPairDgram: 13, unixPairDgramNonblock: 13, unixPairRaw: 13,
  });
});

test('connect is denied', options, async t => {
  const { root, dataDir } = fixture(t);
  const names = [path.join(root, 'host.sock'), `\0arc-test-${crypto.randomBytes(8).toString('hex')}`];
  const listeners = [];
  for (const name of names) {
    const listener = { name, count: 0, server: net.createServer(socket => { listener.count += 1; socket.destroy(); }) };
    t.after(() => listener.server.close());
    listener.server.listen(name);
    await once(listener.server, 'listening');
    listeners.push(listener);
  }
  const script = `${prelude}
probe('pathname', lambda: socket.socket(socket.AF_UNIX).connect(${JSON.stringify(names[0])}))
probe('abstract', lambda: socket.socket(socket.AF_UNIX).connect(b'\\0' + ${JSON.stringify(names[1].slice(1))}.encode()))
print(json.dumps(result))`;
  const child = spawn(binary, sandboxed(dataDir, script), { env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const [status] = await once(child, 'close');
  assert.equal(status, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), { pathname: 13, abstract: 13 });
  // A control connection from outside is queued after anything the sandbox could have sent.
  for (const listener of listeners) {
    const accepted = once(listener.server, 'connection');
    const client = net.connect(listener.name);
    await accepted;
    client.destroy();
    assert.equal(listener.count, 1, JSON.stringify(listener.name));
  }
});

test('bind limited to data-dir', options, t => {
  const { root, dataDir } = fixture(t);
  const result = probe(dataDir, `
probe('inside', lambda: socket.socket(socket.AF_UNIX).bind(${JSON.stringify(path.join(dataDir, 's.sock'))}))
probe('outside', lambda: socket.socket(socket.AF_UNIX).bind(${JSON.stringify(path.join(root, 'outside.sock'))}))
`);
  assert.deepEqual(result, { inside: 0, outside: 13 });
});

test('io_uring returns ENOSYS', options, t => {
  const { dataDir } = fixture(t);
  const result = probe(dataDir, `
libc = ctypes.CDLL(None, use_errno=True)
buffer = ctypes.create_string_buffer(256)
for number in (425, 426, 427):
    ctypes.set_errno(0)
    status = libc.syscall(ctypes.c_long(number), ctypes.c_long(1), buffer, ctypes.c_long(0), ctypes.c_long(0), None)
    result[str(number)] = ctypes.get_errno() if status < 0 else 0
`);
  assert.deepEqual(result, { 425: 38, 426: 38, 427: 38 });
});

test('home read denied', options, t => {
  const { dataDir } = fixture(t);
  const marker = path.join(os.homedir(), `arc-sandbox-marker-${crypto.randomBytes(8).toString('hex')}`);
  fs.writeFileSync(marker, 'marker', { flag: 'wx' });
  t.after(() => fs.rmSync(marker, { force: true }));
  const result = probe(dataDir, `probe('marker', lambda: open(${JSON.stringify(marker)}, 'rb'))`);
  assert.deepEqual(result, { marker: 13 });
});

test('x32 syscall kills (x86_64 only)',
  { skip: options.skip || (process.arch !== 'x64' && 'x32 exists only on x86_64') }, t => {
    const { dataDir } = fixture(t);
    const child = run(sandboxed(dataDir, 'import ctypes; ctypes.CDLL(None).syscall(ctypes.c_long(39 | 0x40000000)); print("alive")'));
    assert.equal(child.signal, 'SIGSYS', child.stderr);
    assert.equal(child.stdout, '');
  });

test('program outside exec-root exits 67', options, t => {
  const { root, dataDir } = fixture(t);
  const execRoot = path.join(root, 'exec');
  const sibling = path.join(root, 'exec-sibling');
  fs.mkdirSync(execRoot);
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, 'program'), '#!/bin/sh\necho ran\n', { mode: 0o755 });
  fs.symlinkSync('/bin/sh', path.join(execRoot, 'link'));
  // Outside, a sibling sharing the root's name prefix, and a symlink inside that leaves the root.
  for (const program of ['/bin/sh', path.join(sibling, 'program'), path.join(execRoot, 'link')]) {
    const child = run(['--exec-root', execRoot, '--data-dir', dataDir, '--', program, '-c', 'echo ran']);
    assert.equal(child.status, 67, `${program}: ${child.stderr}`);
    assert.equal(child.stdout, '');
    assert.match(child.stderr, /^arc-sandbox: [^\n]+\n$/);
  }
});

test('usage error exits 64', options, t => {
  const { dataDir } = fixture(t);
  const roots = ['--exec-root', '/usr', '--data-dir', dataDir];
  for (const args of [
    [], ['--unknown'], ['--check', 'extra'], ['--print-rules'], ['--print-rules', ...roots, '--', '/bin/sh'],
    ['--exec-root', '/usr', '--', '/bin/sh'], [...roots], [...roots, '--'], [...roots, '/bin/sh'],
    [...roots, '--exec-root', '/usr', '--', '/bin/sh'],
    ['--exec-root', 'usr', '--data-dir', dataDir, '--', '/bin/sh'],
    ['--exec-root', '/usr', '--data-dir', 'dd', '--', '/bin/sh'],
  ]) {
    const child = run(args);
    assert.equal(child.status, 64, `${JSON.stringify(args)}: ${child.stderr}`);
    assert.equal(child.stdout, '');
  }
});
