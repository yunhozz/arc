import test from 'node:test';
import assert from 'node:assert/strict';
import fs, {readFileSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const devDependencies = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).devDependencies;
const script = path.join(repo, 'scripts/build-mcp.mjs');
const output = 'lib/mcp/example.mjs';
const runtimeOutput = 'lib/runtime/entry.mjs';
const RUNTIME_ENTRY = "import { neighbor } from './neighbor.mjs';\nexport const value = neighbor;\n";

function runBuild(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: {...process.env, ARC_MCP_SYSTEM: 'off'},
  });
}

function fixture(t, typescript = devDependencies.typescript) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-build-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    devDependencies: {typescript, '@types/node': devDependencies['@types/node']},
  }));
  fs.writeFileSync(path.join(root, 'tsconfig.mcp.json'), JSON.stringify({
    compilerOptions: {
      strict: true, module: 'nodenext', moduleResolution: 'nodenext', target: 'es2023',
      rootDir: 'src/mcp', outDir: 'lib/mcp', types: ['node'],
    },
    include: ['src/mcp/*.mts'],
  }));
  fs.mkdirSync(path.join(root, 'src/mcp'), {recursive: true});
  fs.mkdirSync(path.join(root, 'lib/mcp'), {recursive: true});
  fs.writeFileSync(path.join(root, 'src/mcp/example.mts'), 'export const value: number = 42;\n');
  fs.writeFileSync(path.join(root, output), 'export const value = 42;\n');
  fs.copyFileSync(path.join(repo, 'tsconfig.runtime.json'), path.join(root, 'tsconfig.runtime.json'));
  fs.mkdirSync(path.join(root, 'src/runtime'), {recursive: true});
  fs.mkdirSync(path.join(root, 'lib/runtime'), {recursive: true});
  fs.writeFileSync(path.join(root, 'src/runtime/entry.mts'),
    "import {neighbor} from './neighbor.mjs';\nexport const value: number = neighbor;\n");
  fs.writeFileSync(path.join(root, 'src/runtime/neighbor.mts'), 'export const neighbor: number = 1;\n');
  fs.writeFileSync(path.join(root, 'lib/runtime/neighbor.mjs'), 'export const neighbor = 1;\n');
  fs.writeFileSync(path.join(root, runtimeOutput), RUNTIME_ENTRY);
  return root;
}

function assertFailure(result, diagnostic) {
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /mcp build/);
  assert.match(result.stderr, diagnostic);
}

test('check passes on committed outputs', () => {
  const result = runBuild('--check');
  assert.equal(result.status, 0, result.stderr);
});

test('build-mcp --check without outputs asks to build first', t => {
  for (const relative of ['lib/mcp', 'lib/runtime']) {
    const root = fixture(t);
    fs.rmSync(path.join(root, relative), {recursive: true});
    assertFailure(runBuild('--root', root, '--check'), /build first/);
  }
});

test('build.mjs --check passes after build and fails after a source edit', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-build-test-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const relative of ['package.json', 'tsconfig.mcp.json', 'tsconfig.runtime.json', 'src', 'lib/policy']) {
    fs.cpSync(path.join(repo, relative), path.join(root, relative), {recursive: true});
  }
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  const run = (...args) => spawnSync(process.execPath, [path.join(repo, 'scripts/build.mjs'), '--root', root, ...args], {
    encoding: 'utf8',
  });

  const built = run();
  assert.equal(built.status, 0, built.stderr);
  for (const name of ['server.mjs', 'pair-server.mjs']) assert.ok(fs.existsSync(path.join(root, 'lib/mcp', name)), name);
  const checked = run('--check');
  assert.equal(checked.status, 0, checked.stderr);
  fs.appendFileSync(path.join(root, 'src/runtime/scope.mts'), '\n// drift\n');
  assertFailure(run('--check'), /lib\/runtime\/scope\.mjs differs from the generated file/);
});

test('check detects edited output', t => {
  const root = fixture(t);
  const edited = 'export const value = 42;\n// edited\n';
  const file = path.join(root, output);
  fs.writeFileSync(file, edited);
  assertFailure(runBuild('--root', root, '--check'), /example\.mjs.*differs/);
  assert.equal(fs.readFileSync(file, 'utf8'), edited);
});

test('check detects orphan output', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'lib/mcp/orphan.mjs'), '');
  assertFailure(runBuild('--root', root, '--check'), /orphan\.mjs/);
});

test('build-mcp removes stale MCP outputs and keeps generated modules', t => {
  const root = fixture(t);
  const stale = path.join(root, 'lib/mcp/stale-old.mjs');
  const nestedStale = path.join(root, 'lib/mcp/nested/example.mjs');
  fs.writeFileSync(stale, '');
  fs.mkdirSync(path.dirname(nestedStale));
  fs.writeFileSync(nestedStale, '');

  const result = runBuild('--root', root);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.existsSync(nestedStale), false);
  assert.equal(fs.readFileSync(path.join(root, output), 'utf8'), 'export const value = 42;\n');
});

test('check rejects non-exact typescript version', t => {
  const root = fixture(t, '^7.0.2');
  assertFailure(runBuild('--root', root, '--check'), /typescript.*exact/);
});

test('type error fails build', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'src/mcp/example.mts'), 'export const value: number = "wrong";\n');
  assertFailure(runBuild('--root', root), /TS2322/);
  assert.equal(fs.readFileSync(path.join(root, output), 'utf8'), 'export const value = 42;\n');
});

test('runtime check detects edited lib/runtime output', t => {
  const root = fixture(t);
  const file = path.join(root, runtimeOutput);
  const edited = `${RUNTIME_ENTRY}// edited\n`;
  fs.writeFileSync(file, edited);
  assertFailure(runBuild('--root', root, '--check'), /entry\.mjs.*differs/);
  assert.equal(fs.readFileSync(file, 'utf8'), edited);
});

test('runtime check rejects output without source', t => {
  const root = fixture(t);
  const passing = runBuild('--root', root, '--check');
  assert.equal(passing.status, 0, passing.stderr);
  const orphan = path.join(root, 'lib/runtime/orphan.mjs');
  fs.writeFileSync(orphan, 'export {};\n');
  assertFailure(runBuild('--root', root, '--check'), /lib\/runtime\/orphan\.mjs has no source/);
  fs.rmSync(orphan);
  fs.mkdirSync(path.join(root, 'lib/runtime/adapters'));
  fs.writeFileSync(path.join(root, 'lib/runtime/adapters/orphan.mjs'), 'export {};\n');
  assertFailure(runBuild('--root', root, '--check'), /lib\/runtime\/adapters\/orphan\.mjs has no source/);
});

test('runtime output keeps relative import specifier', t => {
  const root = fixture(t);
  fs.rmSync(path.join(root, runtimeOutput));
  const result = runBuild('--root', root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(path.join(root, runtimeOutput), 'utf8'), /from '\.\/neighbor\.mjs'/);
  assert.equal(fs.readFileSync(path.join(root, 'lib/runtime/neighbor.mjs'), 'utf8'), 'export const neighbor = 1;\n');
  assert.deepEqual(fs.readdirSync(path.join(root, 'lib/runtime')).sort(), ['entry.mjs', 'neighbor.mjs']);
});

const nestedOutput = 'lib/runtime/adapters/nested.mjs';

function nestedFixture(t) {
  const root = fixture(t);
  fs.rmSync(path.join(root, 'lib/runtime'), {recursive: true});
  fs.mkdirSync(path.join(root, 'lib/runtime'));
  fs.writeFileSync(path.join(root, 'src/runtime/entry.mts'), 'export const value: number = 1;\n');
  fs.mkdirSync(path.join(root, 'src/runtime/adapters'));
  fs.writeFileSync(path.join(root, 'src/runtime/adapters/nested.mts'),
    "import {value} from '../entry.mjs';\nexport const nested: number = value;\n");
  return root;
}

test('runtime sources without JS imports build into matching subdirectories', t => {
  const root = nestedFixture(t);
  const result = runBuild('--root', root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(root, runtimeOutput), 'utf8'), 'export const value = 1;\n');
  assert.equal(fs.readFileSync(path.join(root, nestedOutput), 'utf8'),
    "import { value } from '../entry.mjs';\nexport const nested = value;\n");
  const checked = runBuild('--root', root, '--check');
  assert.equal(checked.status, 0, checked.stderr);
});

test('runtime check detects edited nested output', t => {
  const root = nestedFixture(t);
  assert.equal(runBuild('--root', root).status, 0);
  fs.appendFileSync(path.join(root, nestedOutput), '// edited\n');
  assertFailure(runBuild('--root', root, '--check'), /lib\/runtime\/adapters\/nested\.mjs differs from the generated file/);
  fs.rmSync(path.join(root, nestedOutput));
  assertFailure(runBuild('--root', root, '--check'), /lib\/runtime\/adapters\/nested\.mjs differs from the generated file/);
});

test('runtime type error leaves every output unchanged', t => {
  const root = fixture(t);
  fs.writeFileSync(path.join(root, 'src/mcp/example.mts'), 'export const value: number = 43;\n');
  fs.writeFileSync(path.join(root, 'src/runtime/entry.mts'), 'export const value: number = "wrong";\n');
  assertFailure(runBuild('--root', root), /TS2322/);
  assert.equal(fs.readFileSync(path.join(root, output), 'utf8'), 'export const value = 42;\n');
  assert.equal(fs.readFileSync(path.join(root, runtimeOutput), 'utf8'), RUNTIME_ENTRY);
});
