import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import * as toolAccess from '../../lib/runtime/tool-access.mjs';

const uid = process.getuid();
const mode = async filename => (await fs.lstat(filename)).mode & 0o777;
const api = name => {
  assert.equal(typeof toolAccess[name], 'function', `${name} implements the scratch contract`);
  return toolAccess[name];
};

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-tool-access-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  return {root, scratch: path.join(root, 'scratch'), parent: null, uid};
}

test('createScratch makes 0700 root and four 0700 subdirectories', async t => {
  const createScratch = api('createScratch');
  const input = await fixture(t);
  const previous = process.umask(0o777);
  try { await createScratch(input); } finally { process.umask(previous); }
  assert.equal(await mode(input.scratch), 0o700);
  assert.deepEqual((await fs.readdir(input.scratch)).sort(), ['cache', 'evidence', 'sock', 'tmp']);
  for (const name of ['cache', 'evidence', 'sock', 'tmp']) {
    const stat = await fs.lstat(path.join(input.scratch, name));
    assert.ok(stat.isDirectory(), name);
    assert.equal(stat.mode & 0o777, 0o700, name);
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

test('Claude scratch parent must be an owned real directory', async t => {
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
  assert.equal(await mode(parent), 0o700);
  assert.equal(await mode(scratch), 0o700);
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

  await t.test('skips special entries and stops at the per-file byte limit', async t => {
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
    assert.equal(await mode(path.join(output, 'a.txt')), 0o600);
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
  await fs.mkdir(scratch);
  await fs.symlink(outside, path.join(scratch, 'link'));
  assert.equal(await removeScratch(scratch), true);
  await assert.rejects(fs.lstat(scratch), {code: 'ENOENT'});
  assert.equal(await fs.readFile(path.join(outside, 'keep'), 'utf8'), 'preserve');
  if (uid !== 0) {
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
  assert.equal(context.scratch, '/private/tmp/arc-bridge-aabbccdd');
  assert.equal(context.parent, null);
  assert.equal(context.hostDir, null);
  assert.deepEqual(context.secretEnvNames, []);
  const claude = buildToolContext({...input, platform: 'claude', toolAccess: {
    network: 'domains', domains: ['example.com'], unixSockets: [], paths: [], services: [], envPresets: ['ci'],
  }});
  assert.equal(claude.parent, `/private/tmp/claude-${uid}`);
  assert.equal(claude.scratch, `/private/tmp/claude-${uid}/arc-bridge-aabbccdd`);
  assert.deepEqual(claude.secretEnvNames, ['AWS_REGION', 'Z_TOKEN']);
  assert.equal(Object.fromEntries(claude.env).CI, '1');
  assert.equal(buildToolContext({...input, role: 'arc_scouter'}), null);
  for (const platform of ['grok', 'gemini']) assert.equal(buildToolContext({...input, platform}), null);
});

async function shimFixture(t) {
  const input = await fixture(t);
  const {root, scratch} = input;
  const hostPaths = {gradle: path.join(root, 'gradle'), m2: path.join(root, 'm2'), cargo: path.join(root, 'cargo')};
  await toolAccess.createScratch(input);
  const prepare = (envPresets, io) => api('prepareToolchainScratch')({scratch, grants: {envPresets}, hostPaths, io});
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
  assert.equal(await mode(dir), 0o700);
  assert.equal(await fs.readlink(path.join(dir, dist)), valid);
  const marker = await fs.lstat(path.join(dir, name + '.zip.ok'));
  assert.ok(marker.isFile());
  assert.equal(marker.size, 0);
  assert.equal(marker.mode & 0o777, 0o600);
  assert.deepEqual(await fs.readdir(path.dirname(dir)), ['abc123']);
});

test('gradle shim writes exact gradle.properties', async t => {
  const {scratch, prepare} = await shimFixture(t);
  await prepare(['gradle']);
  const filename = path.join(scratch, 'cache/gradle/gradle.properties');
  assert.equal(await fs.readFile(filename, 'utf8'), 'org.gradle.vfs.watch=false\nkotlin.compiler.execution.strategy=in-process\n');
  assert.equal(await mode(filename), 0o600);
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
  const {scratch, prepare} = await shimFixture(t);
  for (const envPresets of [['base', 'caches'], ['go']]) {
    assert.deepEqual(await prepare(envPresets), {created: []});
    assert.deepEqual(await fs.readdir(path.join(scratch, 'cache')), []);
  }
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
  async function hostDigest() {
    const hash = createHash('sha256');
    async function walk(dir) {
      for (const name of (await fs.readdir(dir)).sort()) {
        const filename = path.join(dir, name);
        const stat = await fs.lstat(filename);
        hash.update(JSON.stringify([filename, stat.mtimeMs, stat.size]));
        if (stat.isDirectory()) await walk(filename);
      }
    }
    await walk(hostPaths.gradle);
    return hash.digest('hex');
  }
  const before = await hostDigest();
  const {created} = await prepare(['gradle']);
  assert.equal(created.length, 1);
  assert.equal(await hostDigest(), before);
  assert.equal(await toolAccess.removeScratch(scratch), true);
  assert.ok((await fs.lstat(target)).isDirectory());
  assert.equal(await hostDigest(), before);
});
