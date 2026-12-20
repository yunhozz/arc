import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const repository = fileURLToPath(new URL('../../', import.meta.url));
const script = path.join(repository, 'scripts/related-tests.mjs');
const registryPath = 'tests/node/fixtures/pinned-outputs.json';
const runtime = 'src/runtime/verification.mts';
const fragments = 'lib/prompts/agent-fragments.json';
const deleted = 'src/example/deleted.mts';
const consumer = 'tests/node/example.test.mjs';
const fixtures = 'tests/node/fixtures';
const pin = {
  id: 'example',
  kind: 'text',
  run: consumer,
  files: [consumer],
  sources: ['src/example/'],
  update: 'Update the example.',
};

function write(root, file, text) {
  const filename = path.join(root, file);
  fs.mkdirSync(path.dirname(filename), {recursive: true});
  fs.writeFileSync(filename, text);
}

function fixture(t, pins = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-related-tests-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  write(root, registryPath, JSON.stringify({version: 1, pins, ignored: []}));
  return root;
}

function run(root, args, input) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8', input,
  });
  assert.ifError(result.error);
  assert.doesNotMatch(result.stderr, /Cannot find module.*related-tests\.mjs/, 'related-tests CLI is missing');
  return result;
}

function output(root, args, input) {
  const result = run(root, args, input);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return result.stdout;
}

test('pinned maps runtime sources and agent fragments', () => {
  const {pinned} = JSON.parse(output(repository, ['--json', runtime, fragments]));
  const runs = changed => pinned.filter(item => item.changed === changed).map(item => item.run);
  assert.ok(runs(runtime).includes('tests/node/runtime-versions.test.mjs'));
  assert.ok(runs(fragments).includes('tests/node/installed-layout-golden.test.mjs'));
  assert.ok(runs(fragments).includes('tests/node/plan.test.mjs'));
});

test('text and json output follow the contract', t => {
  const root = fixture(t, [pin]);
  write(root, consumer, [deleted, 'deleted.mts', 'src/example'].join('\n'));
  write(root, 'tests/node/unrelated.test.mjs', 'xdeleted.mts deleted.mts-extra src\n');
  const args = [deleted, 'src\\example\\deleted.mts', deleted];
  assert.equal(output(root, args), [
    ['pinned', consumer, pin.id, deleted, pin.update],
    ['reference', consumer, 'directory', deleted],
    ['reference', consumer, 'name', deleted],
    ['reference', consumer, 'path', deleted],
    ['reference', registryPath, 'directory', deleted],
  ].map(row => row.join('\t')).join('\n') + '\n');
  assert.deepEqual(JSON.parse(output(root, ['--json', ...args])), {
    version: 1,
    changed: [deleted],
    pinned: [{id: pin.id, run: pin.run, files: pin.files, changed: deleted, update: pin.update}],
    references: [
      {file: consumer, match: 'directory', changed: deleted},
      {file: consumer, match: 'name', changed: deleted},
      {file: consumer, match: 'path', changed: deleted},
      {file: registryPath, match: 'directory', changed: deleted},
    ],
  });
});

test('exit codes', t => {
  const root = fixture(t);
  assert.equal(output(root, ['unrelated.mts']), '');
  for (const args of [[], ['/outside'], ['C:\\outside'], ['../x'], ['--unknown']]) {
    const result = run(root, args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
  }
  fs.rmSync(path.join(root, registryPath));
  assert.equal(run(root, [deleted]).status, 1);
  for (const invalid of ['{', 'null', '{"version":1,"pins":[{}],"ignored":[]}']) {
    write(root, registryPath, invalid);
    assert.equal(run(root, [deleted]).status, 1);
  }
});

test('stdin and deleted paths are accepted', t => {
  const root = fixture(t, [pin]);
  const json = JSON.parse(output(root, ['--stdin', '--json', 'z.mjs'], `${deleted}\r\n${deleted}\r\n`));
  assert.deepEqual(json.changed, [deleted, 'z.mjs']);
  assert.equal(json.pinned[0].changed, deleted);
  assert.equal(run(root, ['--stdin'], '\n').status, 2);
});

test('fixture matches add the tests that name the fixture', t => {
  const root = fixture(t);
  const fixtureName = `${fixtures}/example.json`;
  write(root, fixtureName, deleted);
  write(root, consumer, 'fixtures/example.json');
  write(root, 'tests/test_example.py', 'fixtures/example.json');
  write(root, 'tests/notes.txt', 'example.json');
  const {references} = JSON.parse(output(root, ['--json', deleted]));
  assert.deepEqual(references, [consumer, fixtureName, 'tests/test_example.py'].flatMap(file =>
    ['directory', 'name', 'path'].map(match => ({file, match, changed: deleted}))));
});

test('registry covers every pinned output', async () => {
  const {registryProblems} = await import('../../scripts/related-tests.mjs');
  assert.deepEqual(registryProblems(repository), []);
});

test('unregistered hash or golden file is reported', async t => {
  const {registryProblems} = await import('../../scripts/related-tests.mjs');
  const root = fixture(t);
  write(root, 'tests/hash.py', createHash('sha256').update('synthetic pin').digest('hex'));
  write(root, 'tests/repeated.json', 'a'.repeat(64));
  write(root, 'tests/x-golden.json', '{}');
  const problems = registryProblems(root);
  assert.equal(problems.length, 2, problems.join('\n'));
  assert.ok(problems.some(problem => problem.includes('tests/hash.py')));
  assert.ok(problems.some(problem => problem.includes('tests/x-golden.json')));
});
