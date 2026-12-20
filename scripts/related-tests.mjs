import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const registryFile = 'tests/node/fixtures/pinned-outputs.json';
const contractsFile = 'tests/node/fixtures/instruction-contracts.json';
const fixturePrefix = 'tests/node/fixtures/';
const npmRun = /^npm run ([a-zA-Z0-9:_-]+)$/;
const hashPattern = /(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/gi;
const isText = value => typeof value === 'string' && /\S/.test(value) && !/[\t\r\n\0]/.test(value);

function normalizePath(value) {
  if (!isText(value) || /^[A-Za-z]:/.test(value)) throw new Error('Expected a repository-relative path');
  const relative = path.posix.normalize(value.replaceAll('\\', '/')).replace(/\/$/, '');
  if (!relative || relative.startsWith('/') || relative === '..' || relative.startsWith('../') || relative === '.') {
    throw new Error('Expected a repository-relative path');
  }
  return relative;
}

function isRegistryPath(value, allowDirectory = false) {
  try {
    const relative = normalizePath(value);
    return value === relative || (allowDirectory && value === relative + '/');
  } catch {
    return false;
  }
}

function readJson(root, file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
}

function pathList(value, allowDirectory) {
  return Array.isArray(value) && value.length > 0 &&
    value.every(item => isRegistryPath(item, allowDirectory));
}

export function loadRegistry(root) {
  const registry = readJson(root, registryFile);
  if (registry?.version !== 1 || !Array.isArray(registry.pins) || !Array.isArray(registry.ignored) ||
      !registry.pins.every(pin => isText(pin?.id) && ['hash', 'golden', 'text'].includes(pin.kind) &&
        (isRegistryPath(pin.run) || (isText(pin.run) && npmRun.test(pin.run))) &&
        pathList(pin.files, false) && pathList(pin.sources, true) && isText(pin.update)) ||
      !registry.ignored.every(entry => isRegistryPath(entry?.file) && isText(entry.reason))) {
    throw new Error('Invalid pinned outputs registry');
  }
  return registry;
}

function* testFiles(root, directory = 'tests') {
  const location = path.join(root, directory);
  if (directory === 'tests' && !fs.lstatSync(location, {throwIfNoEntry: false})?.isDirectory()) return;
  for (const entry of fs.readdirSync(location, {withFileTypes: true})) {
    const file = directory + '/' + entry.name;
    if (entry.isDirectory()) yield* testFiles(root, file);
    if (entry.isFile()) yield file;
  }
}

function namePattern(name) {
  const escaped = name.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![A-Za-z0-9_.-])' + escaped + '(?![A-Za-z0-9_.-])');
}

function compareFields(a, b, fields) {
  for (const field of fields) {
    if (a[field] < b[field]) return -1;
    if (a[field] > b[field]) return 1;
  }
  return 0;
}

export function findRelatedTests({root, changed}) {
  const paths = [...new Set(changed.map(normalizePath))].sort();
  const {pins} = loadRegistry(root);
  const texts = [...testFiles(root)].map(file => [file, fs.readFileSync(path.join(root, file), 'utf8')]);
  const consumers = texts.filter(([file]) => /(?:\.test\.mjs$|(?:^|\/)test_[^/]*\.py$)/.test(file));
  const pinned = [];
  const references = new Map();
  for (const change of paths) {
    for (const {id, run, files, sources, update} of pins) {
      if (sources.some(source => source.endsWith('/') ? change.startsWith(source) : change === source)) {
        pinned.push({id, run, files, changed: change, update});
      }
    }
    const name = namePattern(path.posix.basename(change));
    const parent = path.posix.dirname(change);
    const searchDirectory = parent.includes('/') && !parent.startsWith('tests/');
    const add = (file, match) => references.set(JSON.stringify([file, match, change]), {file, match, changed: change});
    for (const [file, content] of texts) {
      const matches = [];
      if (content.includes(change)) matches.push('path');
      if (name.test(content)) matches.push('name');
      if (searchDirectory && content.includes(parent)) matches.push('directory');
      for (const match of matches) add(file, match);
      if (matches.length && file.startsWith(fixturePrefix)) {
        const fixtureName = namePattern(path.posix.basename(file));
        for (const [consumer, text] of consumers) {
          if (fixtureName.test(text)) {
            for (const match of matches) add(consumer, match);
          }
        }
      }
    }
  }
  pinned.sort((a, b) => compareFields(a, b, ['run', 'id', 'changed', 'update']));
  return {
    version: 1,
    changed: paths,
    pinned,
    references: [...references.values()].sort((a, b) => compareFields(a, b, ['file', 'match', 'changed'])),
  };
}

export function registryProblems(root) {
  let registry;
  try {
    registry = loadRegistry(root);
  } catch (error) {
    return [error.message];
  }
  const {pins, ignored} = registry;
  const problems = [];
  const registered = new Set(ignored.map(({file}) => file));
  const files = new Set(registered);
  const sources = new Set();
  const ids = new Set();
  let scripts;
  for (const pin of pins) {
    if (ids.has(pin.id)) problems.push('Duplicate registry id: ' + pin.id);
    ids.add(pin.id);
    const command = npmRun.exec(pin.run);
    if (command) {
      scripts ??= fs.existsSync(path.join(root, 'package.json')) ? readJson(root, 'package.json').scripts ?? {} : {};
      if (!Object.hasOwn(scripts, command[1])) problems.push('Missing npm script: ' + command[1]);
    } else {
      files.add(pin.run);
    }
    for (const file of pin.files) {
      files.add(file);
      registered.add(file);
    }
    for (const source of pin.sources) sources.add(source);
  }
  for (const file of files) {
    if (!fs.statSync(path.join(root, file), {throwIfNoEntry: false})?.isFile()) problems.push('Missing registry file: ' + file);
  }
  for (const source of sources) {
    const stat = fs.statSync(path.join(root, source), {throwIfNoEntry: false});
    if (!(source.endsWith('/') ? stat?.isDirectory() : stat?.isFile())) problems.push('Missing registry source: ' + source);
  }
  for (const file of testFiles(root)) {
    if (registered.has(file)) continue;
    if (/(golden|snapshot|baseline)/i.test(path.posix.basename(file))) {
      problems.push('Unregistered golden, snapshot or baseline file: ' + file);
    }
    if (/\.(mjs|json|py)$/.test(file)) {
      const content = fs.readFileSync(path.join(root, file), 'utf8');
      if ([...content.matchAll(hashPattern)].some(([hash]) => !/^(.)\1*$/.test(hash))) {
        problems.push('Unregistered hash: ' + file);
      }
    }
  }
  if (fs.existsSync(path.join(root, contractsFile))) {
    const {protected: protectedPaths} = readJson(root, contractsFile);
    const covered = new Set(pins.find(({id}) => id === 'protected-files')?.sources);
    for (const file of Object.keys(protectedPaths)) {
      if (!covered.has(file)) problems.push('Missing protected-files source: ' + file);
    }
  }
  return problems.sort();
}

function main(args) {
  const paths = [];
  let json = false;
  let stdin = false;
  let changed;
  try {
    for (const arg of args) {
      if (arg === '--json') json = true;
      else if (arg === '--stdin') stdin = true;
      else if (arg.startsWith('-')) throw new Error('Unknown option: ' + arg);
      else paths.push(arg);
    }
    if (stdin) {
      const lines = fs.readFileSync(0, 'utf8').split(/\r?\n/);
      if (lines.at(-1) === '') lines.pop();
      paths.push(...lines);
    }
    if (!paths.length) throw new Error('Provide at least one repository-relative path');
    changed = paths.map(normalizePath);
  } catch (error) {
    console.error(error.message);
    return 2;
  }

  let result;
  try {
    result = findRelatedTests({root: process.cwd(), changed});
  } catch (error) {
    console.error(error.message);
    return 1;
  }
  if (json) {
    console.log(JSON.stringify(result));
  } else {
    const lines = [
      ...result.pinned.map(({run, id, changed, update}) => ['pinned', run, id, changed, update].join('\t')),
      ...result.references.map(({file, match, changed}) => ['reference', file, match, changed].join('\t')),
    ];
    for (const line of [...new Set(lines)].sort()) console.log(line);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
