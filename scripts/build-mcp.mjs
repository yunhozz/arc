import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

function verifyVersions(root) {
  const {devDependencies} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const name of ['typescript', '@types/node']) {
    const version = devDependencies?.[name];
    if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
      throw new Error(`${name} must have an exact devDependency version`);
    }
    const installed = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
    if (installed.version !== version) {
      throw new Error(`${name} ${installed.version} differs from the exact devDependency version ${version}`);
    }
  }
}

function compile(root, outDir) {
  const result = spawnSync(process.execPath, [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '--project', 'tsconfig.mcp.json', '--outDir', outDir, '--noEmitOnError', '--pretty', 'false',
  ], {cwd: root, encoding: 'utf8'});
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const diagnostics = [result.stdout, result.stderr].map(text => text.trim()).filter(Boolean).join('\n');
    throw new Error(`tsc failed (${result.signal ?? result.status})${diagnostics ? `\n${diagnostics}` : ''}`);
  }
}

function moduleNames(directory) {
  return fs.readdirSync(directory, {withFileTypes: true})
    .filter(entry => !entry.isDirectory() && entry.name.endsWith('.mjs'))
    .map(entry => entry.name).sort();
}

function checkOutputs(expected, actual) {
  const names = new Set(moduleNames(expected));
  for (const name of moduleNames(actual)) {
    if (!names.has(name)) throw new Error(`lib/mcp/${name} has no source`);
  }
  for (const name of names) {
    const output = fs.readFileSync(path.join(actual, name));
    if (!output.equals(fs.readFileSync(path.join(expected, name)))) {
      throw new Error(`lib/mcp/${name} differs from the generated file`);
    }
  }
}

try {
  const {values} = parseArgs({options: {root: {type: 'string'}, check: {type: 'boolean'}}});
  const root = values.root === undefined ? fileURLToPath(new URL('../', import.meta.url)) : path.resolve(values.root);
  const outDir = path.join(root, 'lib/mcp');
  verifyVersions(root);
  if (values.check) {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-build-'));
    try {
      compile(root, temporary);
      checkOutputs(temporary, outDir);
    } finally {
      fs.rmSync(temporary, {recursive: true, force: true});
    }
  } else {
    compile(root, outDir);
  }
  console.log(`mcp build: ${values.check ? 'verified' : 'generated'}`);
} catch (error) {
  console.error(`mcp build: ${error.message}`);
  process.exitCode = 1;
}
