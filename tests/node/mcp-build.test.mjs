import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const script = path.join(repo, 'scripts/build-mcp.mjs');
const output = 'lib/mcp/example.mjs';

function runBuild(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: {...process.env, ARC_MCP_SYSTEM: 'off'},
  });
}

function fixture(t, typescript = '7.0.2') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-build-test-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.symlinkSync(path.join(repo, 'node_modules'), path.join(root, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    devDependencies: {typescript, '@types/node': '22.20.8'},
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
