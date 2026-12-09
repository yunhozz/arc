import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../../lib/runtime/cli.mjs', import.meta.url));
const loadWriter = () => import('../../lib/runtime/handoff-record.mjs');

async function linkedWorktree(t) {
  const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-handoff-')));
  t.after(() => fs.rm(directory, {recursive: true, force: true}));
  const repo = path.join(directory, 'repo');
  const cwd = path.join(directory, 'linked');
  const git = (...args) => execFileSync('git', args, {cwd: directory, stdio: 'pipe'});
  git('init', repo);
  git('-C', repo, '-c', 'user.name=ARC Test', '-c', 'user.email=arc@example.invalid',
    'commit', '--allow-empty', '--no-gpg-sign', '-m', 'Initial commit');
  git('-C', repo, 'worktree', 'add', '--detach', cwd);
  const arc = path.join(repo, '.git', 'arc');
  return {directory, cwd, arc, handoff: path.join(arc, 'handoff')};
}

test('writes and updates record from a linked worktree', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {cwd, handoff} = await linkedWorktree(t);
  const slug = '2026-11-24-task_T7.v3';
  const record = path.join(handoff, `${slug}.md`);
  assert.deepEqual(await writeHandoffRecord({cwd, slug, content: '# Initial\n'}),
    {decision: 'allow', path: record, created: true});
  assert.equal(await fs.readFile(record, 'utf8'), '# Initial\n');
  if (process.platform !== 'win32') assert.equal((await fs.stat(handoff)).mode & 0o777, 0o700);
  assert.deepEqual(await writeHandoffRecord({cwd, slug, content: '# Updated\n'}),
    {decision: 'allow', path: record, created: false});
  assert.equal(await fs.readFile(record, 'utf8'), '# Updated\n');
  assert.deepEqual(await fs.readdir(handoff), [`${slug}.md`]);
});

test('rejects slug with traversal or separators', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {cwd, arc} = await linkedWorktree(t);
  for (const slug of ['../x', 'a/b', '..', '', 'a..b', 'a\\b']) {
    const result = await writeHandoffRecord({cwd, slug, content: '# Record\n'});
    assert.equal(result.decision, 'deny', slug);
    assert.equal(result.reasonCode, 'invalid_slug', slug);
    assert.ok(result.message);
  }
  await assert.rejects(fs.lstat(arc), {code: 'ENOENT'});
});

test('rejects symlinked handoff directory', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {directory, cwd, arc, handoff} = await linkedWorktree(t);
  const outside = path.join(directory, 'outside');
  await fs.mkdir(outside);
  await fs.mkdir(arc);
  await fs.symlink(outside, handoff, 'junction');
  const result = await writeHandoffRecord({cwd, slug: 'task', content: '# Record\n'});
  assert.equal(result.decision, 'deny');
  assert.equal(result.reasonCode, 'path_outside_common_dir');
  assert.ok(result.message);
  assert.deepEqual(await fs.readdir(outside), []);
});

test('reports an unsafe handoff link inside the common directory as a path check failure', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {cwd, arc, handoff} = await linkedWorktree(t);
  const inside = path.join(arc, 'inside');
  await fs.mkdir(inside, {recursive: true});
  await fs.symlink(inside, handoff, 'junction');
  const result = await writeHandoffRecord({cwd, slug: 'task', content: '# Record\n'});
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasonCode, 'handoff_write_failed');
  assert.equal(result.fallback, 'inline');
  assert.match(result.message, /symlink/i);
  assert.deepEqual(await fs.readdir(inside), []);
});

test('holds when the Git common directory has a symlinked ancestor', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {directory, cwd, arc} = await linkedWorktree(t);
  const linkedRepo = path.join(directory, 'repo-link');
  const ancestor = path.dirname(path.dirname(arc));
  await fs.symlink(ancestor, linkedRepo, 'junction');
  const lstat = fs.lstat;
  // Git canonicalizes its output. Simulate the link appearing at the later filesystem inspection.
  const stub = t.mock.method(fs, 'lstat', (filename, ...args) => lstat(filename === ancestor ? linkedRepo : filename, ...args));
  const result = await writeHandoffRecord({cwd, slug: 'task', content: '# Record\n'});
  stub.mock.restore();
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasonCode, 'handoff_write_failed');
  assert.equal(result.fallback, 'inline');
  assert.ok(result.message.includes(ancestor));
  assert.match(result.message, /symlink/i);
  await assert.rejects(fs.lstat(arc), {code: 'ENOENT'});
});

test('a failed temporary file sync leaves the previous handoff and no temporary file', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {cwd, handoff} = await linkedWorktree(t);
  const slug = 'task';
  const filename = path.join(handoff, 'task.md');
  const before = '# Original\n';
  assert.equal((await writeHandoffRecord({cwd, slug, content: before})).decision, 'allow');
  const open = fs.open;
  const stub = t.mock.method(fs, 'open', async (...args) => {
    const handle = await open(...args);
    if (args[1] === 'wx' && path.dirname(args[0]) === handoff) {
      handle.sync = async () => {throw Error('temporary sync failed');};
    }
    return handle;
  });
  const result = await writeHandoffRecord({cwd, slug, content: '# Replacement\n'});
  stub.mock.restore();
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasonCode, 'handoff_write_failed');
  assert.equal(result.fallback, 'inline');
  assert.match(result.message, /temporary sync failed/);
  assert.equal(await fs.readFile(filename, 'utf8'), before);
  assert.deepEqual(await fs.readdir(handoff), ['task.md']);
});

test('reports failure with inline fallback', async t => {
  const {writeHandoffRecord} = await loadWriter();
  const {cwd, arc} = await linkedWorktree(t);
  await fs.writeFile(arc, 'existing file');
  const result = await writeHandoffRecord({cwd, slug: 'task', content: '# Record\n'});
  assert.equal(result.decision, 'hold');
  assert.equal(result.reasonCode, 'handoff_write_failed');
  assert.equal(result.fallback, 'inline');
  assert.ok(result.message);
  assert.equal(await fs.readFile(arc, 'utf8'), 'existing file');
});

test('cli parses handoff-record write options', async t => {
  const {cwd, handoff} = await linkedWorktree(t);
  const run = (slug, input, inputOption = '-') => {
    const result = spawnSync(process.execPath,
      [cli, 'handoff-record', 'write', '--cwd', cwd, '--slug', slug, '--input', inputOption],
      {input, encoding: 'utf8', env: {...process.env, NODE_NO_WARNINGS: '1'}});
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^[^\n]+\n$/);
    return [result.status, JSON.parse(result.stdout)];
  };
  const record = path.join(handoff, 'task.md');
  const input = JSON.stringify({content: '# CLI record\n'});
  assert.deepEqual(run('task', input), [0, {decision: 'allow', path: record, created: true}]);
  assert.equal(await fs.readFile(record, 'utf8'), '# CLI record\n');
  const [denied, denial] = run('../task', input);
  assert.equal(denied, 2);
  assert.equal(denial.reasonCode, 'invalid_slug');
  for (const [body, inputOption] of [['{'], ['{"content":""}'], ['{"content":3}'], [input, 'file']]) {
    const [failed, exception] = run('task', body, inputOption);
    assert.equal(failed, 1);
    assert.equal(exception.fallback, 'inline');
  }
  await fs.mkdir(path.join(handoff, 'blocked.md'));
  const [held, hold] = run('blocked', input);
  assert.equal(held, 3);
  assert.equal(hold.reasonCode, 'handoff_write_failed');
  assert.equal(hold.fallback, 'inline');
  assert.equal(await fs.readFile(record, 'utf8'), '# CLI record\n');
});

const revisionHash = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;

async function revisionSource(t, bytes = Buffer.from('# plan\r\n- [ ] T1\r\n')) {
  const workspace = await linkedWorktree(t);
  const {cwd, handoff} = workspace;
  const name = 'plan.md.v2.md';
  const sourcePath = path.join(cwd, 'plan.md');
  await fs.writeFile(sourcePath, bytes);
  return {
    ...workspace,
    bytes,
    input: {sourcePath, contentHash: revisionHash(bytes), name},
    destination: path.join(handoff, 's', 'plan-revisions', name),
  };
}

function assertRevisionFailure(result, decision, reasonCode) {
  assert.equal(result.decision, decision);
  assert.equal(result.reasonCode, reasonCode);
  assert.ok(result.message);
  assert.equal(Object.hasOwn(result, 'fallback'), false);
}

function failTemporaryRevisionCleanup(t) {
  const rm = fs.rm;
  return t.mock.method(fs, 'rm', async (file, ...args) =>
    path.basename(String(file)).startsWith('.revision-') ? Promise.reject(Error('cleanup failed')) : rm(file, ...args));
}

test('save-revision copies exact bytes from a linked worktree', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, bytes, input, destination} = await revisionSource(t);
  assert.deepEqual(await saveRevisionCopy({cwd, slug: 's', ...input}), {
    decision: 'allow', path: destination, contentHash: input.contentHash, created: true,
  });
  assert.ok((await fs.readFile(destination)).equals(bytes));
  const directory = path.dirname(destination);
  if (process.platform !== 'win32') assert.equal((await fs.stat(directory)).mode & 0o777, 0o700);
  assert.deepEqual(await fs.readdir(directory), [input.name]);
});

test('save-revision is idempotent for the same bytes and never overwrites', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, bytes, input, destination} = await revisionSource(t);
  const options = {cwd, slug: 's', ...input};
  assert.equal((await saveRevisionCopy(options)).created, true);
  assert.deepEqual(await saveRevisionCopy(options), {
    decision: 'allow', path: destination, contentHash: input.contentHash, created: false,
  });
  const changed = Buffer.from('# revised\n');
  await fs.writeFile(input.sourcePath, changed);
  assertRevisionFailure(await saveRevisionCopy({...options, contentHash: revisionHash(changed)}),
    'deny', 'revision_exists');
  assert.ok((await fs.readFile(destination)).equals(bytes));
  assert.deepEqual(await fs.readdir(path.dirname(destination)), [input.name]);
});

test('save-revision rejects invalid slug, name and source location', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {directory, cwd, bytes, input, destination} = await revisionSource(t);
  const options = {cwd, slug: 's', ...input};
  assertRevisionFailure(await saveRevisionCopy({...options, slug: '../x'}), 'deny', 'invalid_slug');
  for (const name of ['x.txt', '../x.md']) {
    assertRevisionFailure(await saveRevisionCopy({...options, name}), 'deny', 'invalid_revision_name');
  }
  const outside = path.join(directory, 'outside.md');
  const link = path.join(cwd, 'linked.md');
  await fs.writeFile(outside, bytes);
  await fs.symlink(input.sourcePath, link, 'file');
  for (const sourcePath of [outside, link, 'plan.md', `${cwd}${path.sep}.${path.sep}plan.md`, cwd]) {
    assertRevisionFailure(await saveRevisionCopy({...options, sourcePath}), 'deny', 'source_outside_workspace');
  }
  const copyDirectory = path.dirname(destination);
  const outsideDirectory = path.join(directory, 'outside');
  await fs.mkdir(outsideDirectory);
  await fs.mkdir(path.dirname(copyDirectory), {recursive: true});
  await fs.symlink(outsideDirectory, copyDirectory, 'junction');
  assertRevisionFailure(await saveRevisionCopy(options), 'deny', 'path_outside_common_dir');
  assert.deepEqual(await fs.readdir(outsideDirectory), []);
});

test('save-revision holds hash and UTF-8 failures', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, input, destination} = await revisionSource(t, Buffer.from([0xff]));
  const options = {cwd, slug: 's', ...input};
  assertRevisionFailure(await saveRevisionCopy({...options, contentHash: revisionHash('wrong')}),
    'hold', 'revision_source_mismatch');
  assertRevisionFailure(await saveRevisionCopy(options), 'hold', 'revision_not_utf8');
  await assert.rejects(fs.lstat(destination), {code: 'ENOENT'});
});

test('save-revision holds a write failure without fallback', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, input, destination} = await revisionSource(t);
  const directory = path.dirname(destination);
  await fs.mkdir(path.dirname(directory), {recursive: true});
  await fs.writeFile(directory, 'existing file');
  assertRevisionFailure(await saveRevisionCopy({cwd, slug: 's', ...input}), 'hold', 'handoff_write_failed');
  assert.equal(await fs.readFile(directory, 'utf8'), 'existing file');
});

test('save-revision keeps an allowed copy when temporary cleanup fails', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, bytes, input, destination} = await revisionSource(t);
  const options = {cwd, slug: 's', ...input};
  const stub = failTemporaryRevisionCleanup(t);
  const first = await saveRevisionCopy(options);
  const second = await saveRevisionCopy(options);
  stub.mock.restore();

  const expected = {decision: 'allow', path: destination, contentHash: input.contentHash, created: true};
  assert.deepEqual(first, expected);
  assert.ok((await fs.readFile(destination)).equals(bytes));
  assert.deepEqual(second, {...expected, created: false});
});

test('save-revision keeps revision_exists when temporary cleanup fails', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, bytes, input, destination} = await revisionSource(t);
  const options = {cwd, slug: 's', ...input};
  assert.equal((await saveRevisionCopy(options)).created, true);
  const changed = Buffer.from('# revised\n');
  await fs.writeFile(input.sourcePath, changed);
  const stub = failTemporaryRevisionCleanup(t);
  const result = await saveRevisionCopy({...options, contentHash: revisionHash(changed)});
  stub.mock.restore();

  assertRevisionFailure(result, 'deny', 'revision_exists');
  assert.ok((await fs.readFile(destination)).equals(bytes));
});

test('save-revision keeps the write failure when temporary cleanup fails', async t => {
  const {saveRevisionCopy} = await loadWriter();
  const {cwd, input} = await revisionSource(t);
  const stub = failTemporaryRevisionCleanup(t);
  const link = t.mock.method(fs, 'link', async () => {
    throw Object.assign(Error('link failed'), {code: 'EPERM'});
  });
  const result = await saveRevisionCopy({cwd, slug: 's', ...input});
  stub.mock.restore();
  link.mock.restore();

  assertRevisionFailure(result, 'hold', 'handoff_write_failed');
  assert.match(result.message, /link failed/);
  assert.doesNotMatch(result.message, /cleanup failed/);
});

test('cli parses handoff-record save-revision', async t => {
  const {cwd, input, destination} = await revisionSource(t);
  const run = (slug, body, inputOption = '-') => {
    const result = spawnSync(process.execPath,
      [cli, 'handoff-record', 'save-revision', '--cwd', cwd, '--slug', slug, '--input', inputOption],
      {input: body, encoding: 'utf8', env: {...process.env, NODE_NO_WARNINGS: '1'}});
    assert.ifError(result.error);
    assert.equal(result.stderr, '');
    assert.match(result.stdout, /^[^\n]+\n$/);
    return [result.status, JSON.parse(result.stdout)];
  };
  const body = JSON.stringify(input);
  assert.deepEqual(run('s', body), [0, {
    decision: 'allow', path: destination, contentHash: input.contentHash, created: true,
  }]);
  const [denied, denial] = run('../s', body);
  assert.equal(denied, 2);
  assertRevisionFailure(denial, 'deny', 'invalid_slug');
  for (const args of [
    ['{"sourcePath":1}'],
    [JSON.stringify({...input, sourcePath: 1})],
    [JSON.stringify({...input, extra: true})],
    [body, 'file'],
    ['{'],
  ]) {
    const [failed, failure] = run('s', ...args);
    assert.equal(failed, 1);
    assertRevisionFailure(failure, 'hold', 'handoff_write_failed');
  }
  const [held, failure] = run('s', JSON.stringify({...input, contentHash: revisionHash('wrong')}));
  assert.equal(held, 3);
  assertRevisionFailure(failure, 'hold', 'revision_source_mismatch');
});
