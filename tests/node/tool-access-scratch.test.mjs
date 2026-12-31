import {openSync, fstatSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import {realpathSync} from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {mkdirPrivate} from '../../lib/runtime/host-native.mjs';
import {execFileSync} from 'node:child_process';
import * as toolAccess from '../../lib/runtime/tool-access.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';
const uid = process.getuid?.();
const mode = async filename => (await fs.lstat(filename)).mode & 0o777;
const api = name => {
  assert.equal(typeof toolAccess[name], 'function', `${name} implements the scratch contract`);
  return toolAccess[name];
};

async function fixture(t) {
  // win32: owner-checked cleanup needs a root owned by the current user, so create it privately.
  const base = path.join(os.tmpdir(), 'arc-tool-access-');
  let made = base + randomUUID().slice(0, 8);
  if (process.platform === 'win32') await mkdirPrivate(made); else made = await fs.mkdtemp(base);
  const root = await fs.realpath(made);
  t.after(() => removeTree(root));
  return {root, scratch: path.join(root, 'scratch'), parent: null, uid};
}

test('createScratch makes 0700 root and four 0700 subdirectories', async t => {
  const createScratch = api('createScratch');
  const input = await fixture(t);
  const previous = process.umask(0o777);
  try { await createScratch(input); } finally { process.umask(previous); }
  if (process.platform !== 'win32') assert.equal(await mode(input.scratch), 0o700);
  assert.deepEqual((await fs.readdir(input.scratch)).sort(), ['cache', 'evidence', 'sock', 'tmp']);
  for (const name of ['cache', 'evidence', 'sock', 'tmp']) {
    const stat = await fs.lstat(path.join(input.scratch, name));
    assert.ok(stat.isDirectory(), name);
    if (process.platform !== 'win32') assert.equal(stat.mode & 0o777, 0o700, name);
  }
});

test('createScratch refuses pre-existing path of any type', async t => {
  const createScratch = api('createScratch');
  const {root} = await fixture(t);
  const directory = path.join(root, 'directory'), file = path.join(root, 'file'), link = path.join(root, 'link');
  await fs.mkdir(directory);
  await fs.writeFile(file, 'preserve');
  await fs.symlink(directory, link);
  for (const scratch of [directory, file, link]) {
    await assert.rejects(createScratch({scratch, parent: null, uid}), {reasonCode: 'execution_failed'});
  }
  assert.deepEqual(await fs.readdir(directory), []);
  assert.equal(await fs.readFile(file, 'utf8'), 'preserve');
  assert.equal(await fs.readlink(link), directory);
});

test('Claude scratch parent must be an owned real directory', {skip: process.platform === 'win32' && 'POSIX uid: the test creates a foreign owner with uid + 1'}, async t => {
  const createScratch = api('createScratch');
  const {root} = await fixture(t);
  const target = path.join(root, 'target'), parent = path.join(root, 'claude');
  const scratch = path.join(parent, 'scratch');
  await fs.mkdir(target);
  await fs.symlink(target, parent);
  await assert.rejects(createScratch({scratch, parent, uid}), {reasonCode: 'permission_scope_unverified'});
  await assert.rejects(createScratch({scratch: path.join(target, 'scratch'), parent: target, uid: uid + 1}), {reasonCode: 'permission_scope_unverified'});
  assert.deepEqual(await fs.readdir(target), []);
  await fs.unlink(parent);
  await createScratch({scratch, parent, uid});
  if (process.platform !== 'win32') assert.equal(await mode(parent), 0o700);
  if (process.platform !== 'win32') assert.equal(await mode(scratch), 0o700);
});

test('collectEvidence copies only regular entries within limits', async t => {
  const collectEvidence = api('collectEvidence');
  const defaults = {totalBytes: 16, fileBytes: 4, entries: 16, depth: 8};
  async function prepare(t) {
    const {root, scratch} = await fixture(t);
    const evidence = path.join(scratch, 'evidence'), artifactDir = path.join(root, 'artifacts');
    await fs.mkdir(evidence, {recursive: true});
    await fs.mkdir(artifactDir);
    return {root, scratch, evidence, artifactDir, output: path.join(artifactDir, 'evidence')};
  }

  await t.test('skips special entries and stops at the per-file byte limit', {skip: process.platform === 'win32' && 'POSIX FIFO (mkfifo)'}, async t => {
    const {root, scratch, evidence, artifactDir, output} = await prepare(t);
    const secret = path.join(root, 'secret');
    await fs.writeFile(secret, 'secret');
    await fs.writeFile(path.join(evidence, 'a.txt'), 'keep');
    await fs.symlink(secret, path.join(evidence, 'b-link'));
    execFileSync('mkfifo', [path.join(evidence, 'c-fifo')]);
    await fs.writeFile(path.join(evidence, 'd-large'), 'oversized');
    await fs.writeFile(path.join(evidence, 'z-small'), 'x');
    const result = await collectEvidence({scratch, artifactDir, limits: defaults});
    assert.equal(result.copied, 1);
    assert.equal(result.truncated, true);
    assert.ok(result.skipped.includes('b-link'));
    assert.ok(result.skipped.includes('c-fifo'));
    assert.deepEqual(await fs.readdir(output), ['a.txt']);
    assert.equal(await fs.readFile(path.join(output, 'a.txt'), 'utf8'), 'keep');
    if (process.platform !== 'win32') assert.equal(await mode(path.join(output, 'a.txt')), 0o600);
    assert.equal(await fs.readFile(secret, 'utf8'), 'secret');
  });

  await t.test('stops the entire walk on the first entry at depth 9', async t => {
    const {scratch, evidence, artifactDir, output} = await prepare(t);
    const dirs = 'a/b/c/d/e/f/g';
    await fs.mkdir(path.join(evidence, dirs, 'i'), {recursive: true});
    await fs.writeFile(path.join(evidence, dirs, 'h.txt'), 'keep');
    await fs.writeFile(path.join(evidence, dirs, 'i/too-deep.txt'), 'skip');
    await fs.writeFile(path.join(evidence, 'z-small'), 'x');
    const result = await collectEvidence({scratch, artifactDir, limits: defaults});
    assert.equal(result.truncated, true);
    assert.equal(await fs.readFile(path.join(output, dirs, 'h.txt'), 'utf8'), 'keep');
    await assert.rejects(fs.lstat(path.join(output, dirs, 'i/too-deep.txt')), {code: 'ENOENT'});
    await assert.rejects(fs.lstat(path.join(output, 'z-small')), {code: 'ENOENT'});
  });

  await t.test('stops at the 257th entry in lexical DFS order', async t => {
    const {scratch, evidence, artifactDir, output} = await prepare(t);
    for (let index = 256; index >= 0; index--) {
      await fs.writeFile(path.join(evidence, String(index).padStart(3, '0')), '');
    }
    await fs.writeFile(path.join(evidence, 'z-small'), 'x');
    const result = await collectEvidence({scratch, artifactDir, limits: {...defaults, entries: 256}});
    assert.equal(result.copied, 256);
    assert.equal(result.truncated, true);
    assert.equal((await fs.readdir(output)).length, 256);
    await assert.rejects(fs.lstat(path.join(output, '256')), {code: 'ENOENT'});
    await assert.rejects(fs.lstat(path.join(output, 'z-small')), {code: 'ENOENT'});
  });

  await t.test('rejects a destination symlink and stops at the total byte limit', async t => {
    const {root, scratch, evidence, artifactDir, output} = await prepare(t);
    const outside = path.join(root, 'outside');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(evidence, 'a'), '1234');
    await fs.writeFile(path.join(evidence, 'b'), '5678');
    await fs.writeFile(path.join(evidence, 'z-small'), 'x');
    await fs.symlink(outside, output);
    await assert.rejects(collectEvidence({scratch, artifactDir, limits: defaults}));
    assert.deepEqual(await fs.readdir(outside), []);
    await fs.unlink(output);
    const result = await collectEvidence({scratch, artifactDir, limits: {...defaults, totalBytes: 5}});
    assert.equal(result.truncated, true);
    assert.deepEqual(await fs.readdir(output), ['a']);
  });
});

test('removeScratch removes the tree without following symlinks and reports false on failure', async t => {
  const removeScratch = api('removeScratch');
  const {root, scratch} = await fixture(t);
  const outside = path.join(root, 'outside');
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, 'keep'), 'preserve');
  await fs.symlink(outside, scratch);
  assert.equal(await removeScratch(scratch), false);
  await fs.unlink(scratch);
  if (process.platform === 'win32') await mkdirPrivate(scratch); else await fs.mkdir(scratch);
  await fs.symlink(outside, path.join(scratch, 'link'));
  assert.equal(await removeScratch(scratch), true);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  assert.equal(await fs.readFile(path.join(outside, 'keep'), 'utf8'), 'preserve');
  // A read-only parent directory (mode 0o500) is POSIX-only and root ignores it.
  if (process.platform !== 'win32' && uid !== 0) {
    const parent = path.join(root, 'locked'), locked = path.join(parent, 'scratch');
    await fs.mkdir(locked, {recursive: true});
    await fs.chmod(parent, 0o500);
    try {
      assert.equal(await removeScratch(locked), false);
    } finally {
      await fs.chmod(parent, 0o700);
    }
  }
  assert.equal(await removeScratch(scratch), false);
});

test('renderEnv substitutes scratch and sorts keys', () => {
  const renderEnv = api('renderEnv');
  const entries = renderEnv(['base', 'caches'], '/x');
  const keys = entries.map(([key]) => key);
  assert.equal(keys[0], 'AGENT_BROWSER_NO_VERSION_CHECK');
  assert.deepEqual(keys, [...keys].sort());
  assert.ok(entries.every(([, value]) => !value.includes('<S>')));
  assert.equal(Object.fromEntries(entries).TMPDIR, '/x/tmp');
  assert.equal(Object.fromEntries(entries).npm_config_cache, '/x/cache/npm');
  assert.throws(() => renderEnv(['base', 'base'], '/x'));
});

test('buildToolContext is deterministic for the same inputs and null for read roles and grok/gemini without toolAccess', () => {
  const buildToolContext = api('buildToolContext');
  const input = {
    platform: 'codex', role: 'arc_tester', dispatchId: 'aabbccdd-eeff-4000-8000-0123456789ab',
    uid, userHome: '/home/test', homes: {codex: '/home/test/.codex'}, envNames: ['Z_TOKEN', 'PATH', 'AWS_REGION'],
    worktree: '/repo', gitDir: '/repo/.git', gitCommonDir: '/repo/.git',
  };
  const context = buildToolContext(input);
  assert.deepEqual(context, buildToolContext({...input}));
  // On win32 the scratch lives under the user's private Temp, not under /private/tmp.
  // linux uses the verified os.tmpdir() as well (spec 9.7).
  const posixRoot = process.platform === 'linux' ? realpathSync.native(os.tmpdir()) : '/private/tmp';
  assert.equal(context.scratch, process.platform === 'win32' ? path.join(realpathSync.native(os.tmpdir()), 'arc-bridge-aabbccdd') : `${posixRoot}/arc-bridge-aabbccdd`);
  assert.equal(context.parent, null);
  assert.equal(context.hostDir, null);
  assert.deepEqual(context.secretEnvNames, []);
  // Windows has no scratch parent: the Claude scratch sits directly under the verified Temp.
  if (process.platform === 'win32') {
    const claude = buildToolContext({...input, platform: 'claude'});
    assert.equal(claude.parent, null);
    assert.equal(claude.scratch, context.scratch);
  } else {
    const claude = buildToolContext({...input, platform: 'claude', toolAccess: {
      network: 'domains', domains: ['example.com'], unixSockets: [], paths: [], services: [], envPresets: ['ci'],
    }});
    assert.equal(claude.parent, `${posixRoot}/claude-${uid}`);
    assert.equal(claude.scratch, `${posixRoot}/claude-${uid}/arc-bridge-aabbccdd`);
    assert.deepEqual(claude.secretEnvNames, ['AWS_REGION', 'Z_TOKEN']);
    assert.equal(Object.fromEntries(claude.env).CI, '1');
  }
  assert.equal(buildToolContext({...input, role: 'arc_scouter'}), null);
  for (const platform of ['grok', 'gemini']) assert.equal(buildToolContext({...input, platform}), null);
});

async function shimFixture(t) {
  const input = await fixture(t);
  const {root, scratch} = input;
  const hostPaths = Object.fromEntries(['gradle', 'm2', 'cargo', 'corepack', 'poetry-venvs', 'deno'].map(id => [id, path.join(root, id)]));
  await toolAccess.createScratch(input);
  // `created` is internal bookkeeping built with path.join; compare it in the POSIX form on win32.
  const prepare = async (envPresets, io) => {
    const result = await api('prepareToolchainScratch')({scratch, grants: {envPresets}, hostPaths, io});
    return process.platform === 'win32' ? {...result, created: result.created.map(item => item.replaceAll('\\', '/')).sort()} : result;
  };
  return {root, scratch, hostPaths, prepare};
}

async function wrapperDist(host, name, hash, dist, marker = true) {
  const dir = path.join(host, 'wrapper', 'dists', name, hash);
  const target = path.join(dir, dist);
  await fs.mkdir(target, {recursive: true});
  if (marker) await fs.writeFile(path.join(dir, name + '.zip.ok'), '');
  return target;
}

test('gradle shim mirrors valid wrapper dists only', async t => {
  const {root, scratch, hostPaths, prepare} = await shimFixture(t);
  const name = 'gradle-9.7.1-bin', dist = 'gradle-9.7.1';
  const valid = await wrapperDist(hostPaths.gradle, name, 'abc123', dist);
  await wrapperDist(hostPaths.gradle, name, 'missing', dist, false);
  await wrapperDist(hostPaths.gradle, name, 'UPPER', dist);
  await wrapperDist(hostPaths.gradle, 'foo-bin', 'abc123', dist);
  await fs.symlink(path.dirname(valid), path.join(path.dirname(path.dirname(valid)), 'hashlink'));
  const outside = await wrapperDist(root, name, 'abc123', dist);
  const distlink = await wrapperDist(hostPaths.gradle, name, 'distlink', dist);
  await fs.rmdir(distlink);
  await fs.symlink(outside, distlink);
  const folder = 'cache/gradle/wrapper/dists/' + name + '/abc123';
  assert.deepEqual(await prepare(['gradle']), {created: [folder + '/' + dist]});
  const dir = path.join(scratch, folder);
  assert.ok((await fs.lstat(dir)).isDirectory());
  if (process.platform !== 'win32') assert.equal(await mode(dir), 0o700);
  assert.equal(await fs.readlink(path.join(dir, dist)), valid);
  const marker = await fs.lstat(path.join(dir, name + '.zip.ok'));
  assert.ok(marker.isFile());
  assert.equal(marker.size, 0);
  if (process.platform !== 'win32') assert.equal(marker.mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(path.dirname(dir)), ['abc123']);
});

test('gradle shim writes exact gradle.properties', async t => {
  const {scratch, prepare} = await shimFixture(t);
  await prepare(['gradle']);
  const filename = path.join(scratch, 'cache/gradle/gradle.properties');
  assert.equal(await fs.readFile(filename, 'utf8'), 'org.gradle.vfs.watch=false\nkotlin.compiler.execution.strategy=in-process\n');
  if (process.platform !== 'win32') assert.equal(await mode(filename), 0o600);
});

test('gradle shim caps entries at 64', async t => {
  const {hostPaths, prepare} = await shimFixture(t);
  const hashes = Array.from({length: 65}, (_, index) => String(index).padStart(3, '0'));
  for (const hash of [...hashes].reverse()) await wrapperDist(hostPaths.gradle, 'gradle-9-bin', hash, 'gradle-9');
  const {created} = await prepare(['gradle']);
  assert.equal(toolAccess.TOOLCHAIN_SHIM_LIMIT, 64);
  assert.deepEqual(created, hashes.slice(0, 64).map(hash => 'cache/gradle/wrapper/dists/gradle-9-bin/' + hash + '/gradle-9'));
});

test('maven shim mirrors apache-maven dists without ok marker', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const name = 'apache-maven-3.9.9-bin', dist = 'apache-maven-3.9.9';
  const valid = await wrapperDist(hostPaths.m2, name, 'h1', dist, false);
  const relative = 'cache/maven/wrapper/dists/' + name + '/h1/' + dist;
  assert.deepEqual(await prepare(['maven']), {created: [relative]});
  const link = path.join(scratch, relative);
  assert.equal(await fs.readlink(link), valid);
  assert.deepEqual(await fs.readdir(path.dirname(link)), [dist]);
});

test('maven bin shim links the exact regular zip without changing the host tree', async t => {
  const {scratch, hostPaths: {m2}, prepare} = await shimFixture(t);
  const dist = 'apache-maven-3.10.2', name = dist + '-bin';
  const extracted = await wrapperDist(m2, name, 'valid', dist, false);
  await fs.mkdir(path.join(extracted, 'bin'));
  await fs.writeFile(path.join(extracted, 'bin/mvn'), '');
  const zip = path.join(path.dirname(extracted), name + '.zip');
  await fs.writeFile(zip, 'zip fixture');
  const before = await hostDigest(m2);
  const relative = path.posix.join('cache/maven/wrapper/dists', name, 'valid');
  assert.deepEqual(await prepare(['maven']), {
    created: [path.posix.join(relative, dist), path.posix.join(relative, name + '.zip')],
  });
  assert.equal(await fs.readlink(path.join(scratch, relative, name + '.zip')), await fs.realpath(zip));
  assert.equal(await hostDigest(m2), before);
});

test('maven bin shim skips a zip symlink, directory, or wrong name', async t => {
  const {hostPaths: {m2}, prepare} = await shimFixture(t);
  const dist = 'apache-maven-3.10.2', name = dist + '-bin';
  const hashes = ['directory', 'symlink', 'wrongname'];
  const [directory, symlink, wrongName] = await Promise.all(hashes.map(hash => wrapperDist(m2, name, hash, dist, false)));
  const wrongZip = path.join(path.dirname(wrongName), 'other.zip');
  await fs.writeFile(wrongZip, '');
  await fs.mkdir(path.join(path.dirname(directory), name + '.zip'));
  await fs.symlink(wrongZip, path.join(path.dirname(symlink), name + '.zip'));
  assert.deepEqual(await prepare(['maven']), {
    created: hashes.map(hash => path.posix.join('cache/maven/wrapper/dists', name, hash, dist)),
  });
});

test('cargo shim links registry and git when real directories', async t => {
  for (const linkedRegistry of [false, true]) {
    const {scratch, hostPaths, prepare} = await shimFixture(t);
    const git = path.join(hostPaths.cargo, 'git'), registry = path.join(hostPaths.cargo, 'registry');
    await fs.mkdir(git, {recursive: true});
    if (linkedRegistry) await fs.symlink(git, registry);
    else await fs.mkdir(registry);
    const expected = linkedRegistry ? ['cache/cargo/git'] : ['cache/cargo/git', 'cache/cargo/registry'];
    assert.deepEqual(await prepare(['cargo']), {created: expected});
    assert.equal(await fs.readlink(path.join(scratch, 'cache/cargo/git')), git);
    if (linkedRegistry) await assert.rejects(fs.lstat(path.join(scratch, 'cache/cargo/registry')), {code: 'ENOENT'});
    else assert.equal(await fs.readlink(path.join(scratch, 'cache/cargo/registry')), registry);
  }
});

test('shims only for granted presets', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  await populateNewShims(hostPaths);
  for (const envPresets of [['base', 'caches'], ['go'], ['uv']]) {
    assert.deepEqual(await prepare(envPresets), {created: []});
    assert.deepEqual(await fs.readdir(path.join(scratch, 'cache')), []);
  }
});

const mavenName = 'apache-maven-3.9.9';
const mavenRelative = 'cache/maven/wrapper/dists/';

async function onlyScript(host, hash, name = mavenName) {
  const target = path.join(host, 'wrapper', 'dists', name, hash);
  await fs.mkdir(path.join(target, 'bin'), {recursive: true});
  await fs.writeFile(path.join(target, 'bin/mvn'), '');
  return target;
}

test('maven only-script shim links hash directory', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const target = await onlyScript(hostPaths.m2, 'abc123');
  const name = `${mavenRelative}${mavenName}`;
  assert.deepEqual(await prepare(['maven']), {created: [`${name}/abc123`]});
  const directory = path.join(scratch, name);
  assert.ok((await fs.lstat(directory)).isDirectory());
  if (process.platform !== 'win32') assert.equal(await mode(directory), 0o700);
  const link = path.join(directory, 'abc123');
  assert.ok((await fs.lstat(link)).isSymbolicLink());
  assert.equal(await fs.readlink(link), target);
});

test('maven only-script skips invalid entries', async t => {
  const {hostPaths, prepare} = await shimFixture(t);
  const missing = await onlyScript(hostPaths.m2, 'missing');
  await fs.unlink(path.join(missing, 'bin/mvn'));
  const directory = await onlyScript(hostPaths.m2, 'directory');
  await fs.unlink(path.join(directory, 'bin/mvn'));
  await fs.mkdir(path.join(directory, 'bin/mvn'));
  const upper = await onlyScript(hostPaths.m2, 'UPPER');
  await fs.symlink(upper, path.join(path.dirname(upper), 'hashlink'));
  await onlyScript(hostPaths.m2, 'abc123', 'foo-3.9.9');
  assert.deepEqual(await prepare(['maven']), {created: []});
});

test('maven bin and only-script coexist', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const binName = `${mavenName}-bin`;
  const dist = await wrapperDist(hostPaths.m2, binName, 'h1', mavenName, false);
  await onlyScript(hostPaths.m2, 'h1', binName);
  const only = await onlyScript(hostPaths.m2, 'abc123');
  const binHash = `${mavenRelative}${binName}/h1`;
  const onlyHash = `${mavenRelative}${mavenName}/abc123`;
  assert.deepEqual(await prepare(['maven']), {created: [`${binHash}/${mavenName}`, onlyHash]});
  assert.ok((await fs.lstat(path.join(scratch, binHash))).isDirectory());
  assert.equal(await fs.readlink(path.join(scratch, binHash, mavenName)), dist);
  assert.equal(await fs.readlink(path.join(scratch, onlyHash)), only);
});

test('maven shims share cap 64', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const bin = `${mavenName}-bin`;
  const hashes = Array.from({length: 40}, (_, index) => String(index).padStart(2, '0'));
  for (const hash of hashes) {
    const dist = await wrapperDist(hostPaths.m2, bin, hash, mavenName, false);
    await fs.writeFile(path.join(path.dirname(dist), bin + '.zip'), '');
    await onlyScript(hostPaths.m2, hash);
  }
  const {created} = await prepare(['maven']);
  assert.equal(created.length, 64);
  const zip = path.posix.join(mavenRelative, bin, '00', bin + '.zip');
  assert.ok(created.includes(zip));
  assert.ok((await fs.lstat(path.join(scratch, zip))).isSymbolicLink());
  const links = (await fs.readdir(path.join(scratch, mavenRelative), {recursive: true, withFileTypes: true}))
    .filter(entry => entry.isSymbolicLink());
  assert.equal(links.length, 64);
});

test('corepack shim links versions and copies lastKnownGood', async t => {
  const {scratch, hostPaths: {corepack}, prepare} = await shimFixture(t);
  const versions = ['v1/pnpm/9.15.0', 'v1/yarn/4.5.0'];
  for (const version of versions) await fs.mkdir(path.join(corepack, version), {recursive: true});
  const bytes = Buffer.from('{"pnpm":"9.15.0"}\n');
  await fs.writeFile(path.join(corepack, 'lastKnownGood.json'), bytes);
  const cache = path.join(scratch, 'cache/corepack');
  assert.deepEqual(await prepare(['pnpm']), {created: ['lastKnownGood.json', ...versions].map(name => `cache/corepack/${name}`)});
  for (const version of versions) {
    const link = path.join(cache, version);
    assert.ok((await fs.lstat(path.dirname(link))).isDirectory());
    if (process.platform !== 'win32') assert.equal(await mode(path.dirname(link)), 0o700);
    assert.equal(await fs.readlink(link), path.join(corepack, version));
  }
  const copy = path.join(cache, 'lastKnownGood.json');
  assert.ok((await fs.lstat(copy)).isFile());
  if (process.platform !== 'win32') assert.equal(await mode(copy), 0o600);
  assert.deepEqual(await fs.readFile(copy), bytes);
});

test('corepack shim skips invalid entries', async t => {
  for (const kind of ['oversized', 'symlink', 'grew during read']) {
    await t.test(kind, {skip: process.platform === 'win32' && kind === 'grew during read' && 'the size race is injected by mocking fs.promises.open, which win32 bypasses by opening through the native openNoFollow'}, async t => {
      const {root, hostPaths: {corepack}, prepare} = await shimFixture(t);
      for (const name of ['v1/bun/1.0', 'v1/pnpm/9 15']) await fs.mkdir(path.join(corepack, name), {recursive: true});
      await fs.symlink(path.join(corepack, 'v1/bun/1.0'), path.join(corepack, 'v1/pnpm/9.15'));
      const filename = path.join(corepack, 'lastKnownGood.json');
      const hostRoots = [corepack];
      if (kind === 'symlink') {
        const target = path.join(root, 'known-good');
        await fs.writeFile(target, '{}');
        await fs.symlink(target, filename);
        hostRoots.push(target);
      } else {
        await fs.writeFile(filename, Buffer.alloc(kind === 'oversized' ? 65537 : 65536));
      }
      let read = false;
      const open = fs.open;
      t.mock.method(fs, 'open', async (file, ...args) => {
        const handle = await open(file, ...args);
        if (file === filename) {
          t.mock.method(handle, 'readFile', async () => {
            assert.equal(file, filename);
            read = true;
            return Buffer.alloc(65537);
          });
        }
        return handle;
      });
      const before = await hostDigest(...hostRoots);
      const result = await prepare(['pnpm']);
      assert.equal(await hostDigest(...hostRoots), before);
      assert.deepEqual(result, {created: []});
      assert.equal(read, kind === 'grew during read');
    });
  }
});

test('corepack shim caps at 64', async t => {
  const {hostPaths: {corepack}, prepare} = await shimFixture(t);
  for (const [pm, count] of [['pnpm', 40], ['yarn', 25]]) {
    for (let index = 0; index < count; index++) await fs.mkdir(path.join(corepack, 'v1', pm, `1.0.${index}`), {recursive: true});
  }
  await fs.writeFile(path.join(corepack, 'lastKnownGood.json'), '{}');
  const {created} = await prepare(['pnpm']);
  assert.equal(created.filter(name => name.startsWith('cache/corepack/v1/')).length, 64);
  assert.ok(created.includes('cache/corepack/lastKnownGood.json'));
});

test('poetry shim links virtualenvs', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const target = hostPaths['poetry-venvs'];
  assert.deepEqual(await prepare(['poetry']), {created: []});
  delete hostPaths['poetry-venvs'];
  assert.deepEqual(await prepare(['poetry']), {created: []});
  hostPaths['poetry-venvs'] = target;
  await fs.mkdir(target);
  assert.deepEqual(await prepare(['poetry']), {created: ['cache/poetry/virtualenvs']});
  assert.equal(await fs.readlink(path.join(scratch, 'cache/poetry/virtualenvs')), target);
});

test('deno shim links remote and npm only', async t => {
  for (const npmIsLink of [false, true]) {
    const {scratch, hostPaths: {deno}, prepare} = await shimFixture(t);
    const remote = path.join(deno, 'remote'), npm = path.join(deno, 'npm');
    await fs.mkdir(remote, {recursive: true});
    await fs.mkdir(path.join(deno, 'gen'));
    await fs.writeFile(path.join(deno, 'latest.txt'), '');
    if (npmIsLink) await fs.symlink(remote, npm);
    else await fs.mkdir(npm);
    const names = npmIsLink ? ['remote'] : ['npm', 'remote'];
    assert.deepEqual(await prepare(['deno']), {created: names.map(name => `cache/deno/${name}`)});
    const cache = path.join(scratch, 'cache/deno');
    assert.deepEqual((await fs.readdir(cache)).sort(), names);
    for (const name of names) assert.equal(await fs.readlink(path.join(cache, name)), path.join(deno, name));
  }
});

async function populateNewShims(hostPaths) {
  const targets = [
    await onlyScript(hostPaths.m2, 'abc123'), path.join(hostPaths.corepack, 'v1/pnpm/9.15.0'),
    hostPaths['poetry-venvs'], path.join(hostPaths.deno, 'remote'),
  ];
  for (const target of targets.slice(1)) await fs.mkdir(target, {recursive: true});
  await fs.writeFile(path.join(hostPaths.corepack, 'lastKnownGood.json'), '{}');
  return targets;
}

async function hostDigest(...roots) {
  const hash = createHash('sha256');
  async function walk(filename) {
    const stat = await fs.lstat(filename);
    hash.update(JSON.stringify([filename, stat.mtimeMs, stat.size]));
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(filename)).sort()) await walk(path.join(filename, name));
    }
  }
  for (const root of roots) await walk(root);
  return hash.digest('hex');
}

test('new shims leave host tree unchanged and survive removeScratch', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const targets = await populateNewShims(hostPaths);
  const roots = [hostPaths.m2, hostPaths.corepack, hostPaths['poetry-venvs'], hostPaths.deno];
  const before = await hostDigest(...roots);
  const {created} = await prepare(['maven', 'pnpm', 'poetry', 'deno']);
  assert.equal(created.length, 5);
  assert.equal(await hostDigest(...roots), before);
  assert.equal(await toolAccess.removeScratch(scratch), true);
  for (const target of targets) assert.ok((await fs.lstat(target)).isDirectory());
  assert.equal(await hostDigest(...roots), before);
});

test('unreadable host entries are skipped', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  await wrapperDist(hostPaths.gradle, 'gradle-9-bin', 'h1', 'gradle-9');
  const io = {...fs, readdir: async () => { throw Object.assign(Error('unreadable fixture'), {code: 'EACCES'}); }};
  assert.deepEqual(await prepare(['gradle'], io), {created: []});
  assert.ok((await fs.lstat(path.join(scratch, 'cache/gradle/gradle.properties'))).isFile());
});

test('host tree unchanged and survives removeScratch', async t => {
  const {scratch, hostPaths, prepare} = await shimFixture(t);
  const target = await wrapperDist(hostPaths.gradle, 'gradle-9-bin', 'h1', 'gradle-9');
  const before = await hostDigest(hostPaths.gradle);
  const {created} = await prepare(['gradle']);
  assert.equal(created.length, 1);
  assert.equal(await hostDigest(hostPaths.gradle), before);
  assert.equal(await toolAccess.removeScratch(scratch), true);
  assert.ok((await fs.lstat(target)).isDirectory());
  assert.equal(await hostDigest(hostPaths.gradle), before);
});

test('win32 scratch checks the parent SID on its open fd before creating the scratch', async t => {
  const {root} = await fixture(t);
  const sentinel = path.join(root, 'fd');
  await fs.writeFile(sentinel, '');
  t.mock.method(fs, 'mkdir', async () => {});
  t.mock.method(fs, 'chmod', async () => {});
  t.mock.method(fs, 'lstat', fs.stat.bind(fs, root));
  const names = [];
  let checked;
  const native = {
    openRoot() { return openSync(sentinel, 'r'); },
    mkdir(fd, name, mode) {
      fstatSync(fd);
      assert.equal(mode, 0o700);
      names.push(name);
    },
    ownerIsCurrentUser(fd) {
      fstatSync(fd);
      checked = fd;
      return false;
    },
  };
  await assert.rejects(toolAccess.createScratch({scratch: 'C:/base/parent/scratch', parent: 'C:/base/parent', uid},
    {platform: 'win32', native}), {reasonCode: 'permission_scope_unverified'});
  assert.deepEqual(names, ['parent']);
  assert.throws(() => fstatSync(checked), {code: 'EBADF'});
});

test('Windows scratch and recovery evidence are created with the current TokenUser',
  {skip: process.platform !== 'win32' && 'requires Windows security descriptors'}, async t => {
    const {closeSync} = await import('node:fs');
    const {currentOwner, isOwnedByCurrentUser, mkdirPrivate, openDirectoryNoFollowSync, openNoFollow} =
      await import('../../lib/runtime/host-native.mjs');
    const {root, scratch} = await fixture(t);
    const artifactDir = path.join(root, 'artifact');
    await mkdirPrivate(artifactDir);
    const identity = await toolAccess.createScratch({scratch, uid: currentOwner(), artifactDir});
    for (const directory of [scratch, ...['tmp', 'cache', 'sock', 'evidence'].map(name => path.join(scratch, name))]) {
      const fd = openDirectoryNoFollowSync(directory);
      try { assert.equal(isOwnedByCurrentUser(fd), true, directory); }
      finally { closeSync(fd); }
    }
    const {directoryIdentity} = await import('../../lib/runtime/host-native.mjs');
    assert.equal(typeof identity.ino, 'bigint');
    assert.deepEqual(identity, directoryIdentity(scratch));
    await fs.writeFile(path.join(scratch, 'evidence', 'item.txt'), 'evidence');
    assert.equal((await toolAccess.collectEvidence({scratch, artifactDir, identity, recovery: true})).copied, 1);
    const copy = await openNoFollow(path.join(artifactDir, 'evidence', 'item.txt'), 0);
    try { assert.equal(isOwnedByCurrentUser(copy.fd), true); }
    finally { await copy.close(); }
    assert.equal(await toolAccess.removeScratch(scratch, {identity, artifactDir}), true);
  });

// Virtual win32 directory table: lstat reports lossy Numbers, the injected native reports exact BigInt identities.
function virtualWindows(t, dirs) {
  const key = name => name.replaceAll('/', '\\');
  const ids = new Map(Object.entries(dirs).map(([name, ino]) => [key(name), ino]));
  const handles = new Map(), opened = [];
  let counter = 0n;
  const missing = () => Object.assign(Error('missing'), {code: 'ENOENT'});
  t.mock.method(fs, 'lstat', async name => {
    const ino = ids.get(key(name));
    if (ino === undefined) throw missing();
    return {isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, uid: 0,
      size: 0, mtimeMs: 0, ctimeMs: 0, dev: 1, ino: Number(ino)};
  });
  t.mock.method(fs, 'rename', async (from, to) => { ids.set(key(to), ids.get(key(from))); ids.delete(key(from)); });
  t.mock.method(fs, 'rm', async name => { ids.delete(key(name)); });
  t.mock.method(fs, 'rmdir', async name => { ids.delete(key(name)); });
  t.mock.method(fs, 'readdir', async () => []);
  t.mock.method(fs, 'mkdir', async () => {});
  t.mock.method(fs, 'chmod', async () => {});
  const native = {
    openRoot(name) {
      if (!ids.has(key(name))) throw missing();
      const fd = openSync(os.devNull, 'r');
      handles.set(fd, key(name));
      opened.push(fd);
      return fd;
    },
    fstat: fd => ({dev: 1n, ino: ids.get(handles.get(fd)), mode: 0n}),
    ownerIsCurrentUser: () => true,
    mkdir(fd, name) { ids.set(handles.get(fd) + '\\' + name, 2n ** 60n + 100n + ++counter); },
  };
  return {ids, key, native, options: {platform: 'win32', native}, opened};
}

const closedAll = opened => opened.every(fd => { try { fstatSync(fd); return false; } catch (error) { return error.code === 'EBADF'; } });

test('T5c-bigint-identity: win32 scratch cleanup compares exact handle identities above 2^53', async t => {
  const big = 2n ** 60n;
  const w = virtualWindows(t, {'C:\\base': 5n, 'C:\\base\\scratch': big});
  const scratch = 'C:\\base\\scratch';
  assert.equal(Number(big), Number(big + 1n), 'lstat Numbers cannot tell these apart');
  assert.equal(await toolAccess.removeScratch(scratch, {artifactDir: 'C:\\base', identity: {dev: 1n, ino: big + 1n}}, w.options), false);
  assert.equal(w.ids.get(w.key(scratch)), big);
  assert.equal(await toolAccess.removeScratch(scratch, {artifactDir: 'C:\\base', identity: {dev: 1n, ino: big}}, w.options), true);
  assert.equal(w.ids.has(w.key(scratch)), false);
  assert.ok(closedAll(w.opened));
});

test('T5c-bigint-identity: removeScratch without options uses the handle identity as its own source', async t => {
  const w = virtualWindows(t, {'C:\\base': 5n, 'C:\\base\\scratch': 2n ** 60n + 1n});
  assert.equal(await toolAccess.removeScratch('C:/base/scratch', undefined, w.options), true);
  assert.equal(w.ids.has('C:\\base\\scratch'), false);
  assert.ok(closedAll(w.opened));
});

test('T5c-bigint-identity: createScratch returns the BigInt handle identity', async t => {
  const w = virtualWindows(t, {'C:\\base': 5n});
  const identity = await toolAccess.createScratch({scratch: 'C:\\base\\scratch', parent: null, uid: 'S', artifactDir: 'C:\\base'}, w.options);
  assert.equal(typeof identity.ino, 'bigint');
  assert.equal(identity.ino, w.ids.get('C:\\base\\scratch'));
  assert.equal(identity.dev, 1n);
  assert.ok(closedAll(w.opened));
});

test('T5c-bigint-identity: collectEvidence matches the scratch by BigInt identity', async t => {
  const big = 2n ** 60n;
  const w = virtualWindows(t, {'C:\\base': 5n, 'C:\\base\\scratch': big, 'C:\\base\\scratch\\evidence': big + 1n});
  const request = identity => ({scratch: 'C:\\base\\scratch', artifactDir: 'C:\\base', identity});
  assert.equal((await toolAccess.collectEvidence(request({dev: 1n, ino: big}), w.options)).copied, 0);
  await assert.rejects(toolAccess.collectEvidence(request({dev: 1n, ino: big + 1n}), w.options), /Scratch directory changed/);
  assert.ok(closedAll(w.opened));
});

test('T5c-posix-unchanged: POSIX scratch identity stays a Number pair and cleanup works', {skip: process.platform === 'win32' && 'POSIX identity'}, async t => {
  const input = await fixture(t);
  const identity = await toolAccess.createScratch(input);
  assert.equal(typeof identity.dev, 'number');
  assert.equal(typeof identity.ino, 'number');
  assert.equal(await toolAccess.removeScratch(input.scratch, {identity, artifactDir: input.root}), true);
});
