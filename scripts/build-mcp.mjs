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

function compile(root, outDir, project) {
  const result = spawnSync(process.execPath, [
    path.join(root, 'node_modules/typescript/bin/tsc'),
    '--project', project, '--outDir', outDir, '--noEmitOnError', '--pretty', 'false',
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

// Paths relative to directory, with '/' separators, including subdirectories.
function nestedFiles(directory, extension) {
  return fs.readdirSync(directory, {recursive: true, withFileTypes: true})
    .filter(entry => !entry.isDirectory() && entry.name.endsWith(extension))
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
}

function runtimeNames(root) {
  return nestedFiles(path.join(root, 'src/runtime'), '.mts').map(name => name.replace(/\.mts$/, '.mjs'));
}

// Every lib/runtime module is generated from src/runtime.
function checkRuntimeOutputs(root, generated) {
  const names = new Set(runtimeNames(root));
  for (const name of nestedFiles(path.join(root, 'lib/runtime'), '.mjs')) {
    if (!names.has(name)) throw new Error(`lib/runtime/${name} has no source`);
  }
  for (const name of names) {
    const target = path.join(root, 'lib/runtime', name);
    const output = fs.readFileSync(path.join(generated, 'src/runtime', name));
    if (!fs.existsSync(target) || !output.equals(fs.readFileSync(target))) {
      throw new Error(`lib/runtime/${name} differs from the generated file`);
    }
  }
}

function copyOutputs(generated, names, outDir) {
  for (const name of names) {
    const target = path.join(outDir, name);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(path.join(generated, name), target);
  }
}

try {
  const {values} = parseArgs({options: {root: {type: 'string'}, check: {type: 'boolean'}}});
  const root = values.root === undefined ? fileURLToPath(new URL('../', import.meta.url)) : path.resolve(values.root);
  const outDir = path.join(root, 'lib/mcp');
  if (values.check && [outDir, path.join(root, 'lib/runtime')].some(directory =>
    !fs.statSync(directory, {throwIfNoEntry: false})?.isDirectory())) {
    throw new Error('generated outputs are missing; build first (node scripts/build.mjs)');
  }
  verifyVersions(root);
  const mcpTemporary = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-build-'));
  const runtimeTemporary = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-runtime-build-'));
  try {
    compile(root, mcpTemporary, 'tsconfig.mcp.json');
    compile(root, runtimeTemporary, 'tsconfig.runtime.json');
    if (values.check) {
      checkOutputs(mcpTemporary, outDir);
      checkRuntimeOutputs(root, runtimeTemporary);
    } else {
      const names = new Set(nestedFiles(mcpTemporary, '.mjs'));
      copyOutputs(mcpTemporary, names, outDir);
      if (fs.existsSync(outDir)) {
        for (const name of nestedFiles(outDir, '.mjs')) {
          if (!names.has(name)) fs.unlinkSync(path.join(outDir, name));
        }
      }
      copyOutputs(path.join(runtimeTemporary, 'src/runtime'), runtimeNames(root), path.join(root, 'lib/runtime'));
    }
  } finally {
    fs.rmSync(mcpTemporary, {recursive: true, force: true});
    fs.rmSync(runtimeTemporary, {recursive: true, force: true});
  }
  console.log(`mcp build: ${values.check ? 'verified' : 'generated'}`);
} catch (error) {
  console.error(`mcp build: ${error.message}`);
  process.exitCode = 1;
}
