import fs from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {nativeInputDigest} from './native-input-digest.mjs';

const required = ['darwin-arm64', 'darwin-x64', 'linux-arm64-gnu', 'linux-x64-gnu', 'win32-x64'];
const requiredExecutables = new Map([
  ['linux-arm64-gnu', {name: 'arc-sandbox', file: 'arc-sandbox'}],
  ['linux-x64-gnu', {name: 'arc-sandbox', file: 'arc-sandbox'}],
  ['win32-x64', {name: 'arc-launcher', file: 'arc-launcher.exe'}],
]);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isPlainName = file => typeof file === 'string' && /^(?!\.{1,2}$)[^/\\]+$/.test(file);

function records(root) {
  try {
    const {artifacts} = JSON.parse(fs.readFileSync(path.join(root, 'prebuilds/index.json'), 'utf8'));
    if (!artifacts || typeof artifacts !== 'object' || Array.isArray(artifacts)) throw new Error('artifacts is not an object');
    return artifacts;
  } catch (error) {
    throw new Error(`Cannot read prebuilds/index.json: ${error.message}`, {cause: error});
  }
}

function hashMatches(file, sha256) {
  try {
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex') === sha256;
  } catch {
    return false;
  }
}

function mismatchedFiles(root, artifacts) {
  const mismatched = [];
  for (const [tuple, record] of Object.entries(artifacts)) {
    const verify = (name, file, sha256) => {
      if (!isPlainName(file)) mismatched.push(`${tuple}/${name}`);
      else if (!hashMatches(path.join(root, 'prebuilds', tuple, file), sha256)) mismatched.push(`${tuple}/${file}`);
    };
    verify('arc_safe_fs.node', 'arc_safe_fs.node', record?.sha256);
    const executables = record?.executables === undefined ? {} : record.executables;
    if (isObject(executables)) {
      for (const [name, entry] of Object.entries(executables)) verify(name, entry?.file, entry?.sha256);
    } else {
      mismatched.push(`${tuple}/executables`);
    }
    const needed = requiredExecutables.get(tuple);
    if (needed && !(isObject(executables) && Object.hasOwn(executables, needed.name))) mismatched.push(`${tuple}/${needed.file}`);
  }
  return mismatched.sort();
}

try {
  const {values} = parseArgs({options: {root: {type: 'string'}}});
  const root = path.resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url)));
  const artifacts = records(root);
  const expected = nativeInputDigest(root);
  const stale = Object.keys(artifacts).filter(name => artifacts[name]?.nativeInputDigest !== expected).sort();
  const missing = required.filter(name => !Object.hasOwn(artifacts, name));
  const mismatched = mismatchedFiles(root, artifacts);
  if (stale.length || missing.length || mismatched.length) {
    if (stale.length) console.error(`Stale prebuilds: ${stale.join(', ')}`);
    if (missing.length) console.error(`Missing prebuild records: ${missing.join(', ')}`);
    if (mismatched.length) console.error(`Mismatched prebuild files: ${mismatched.join(', ')}`);
    console.error('Rebuild all 5 tuples with the "Native installer prebuilds" workflow and commit them together.');
    process.exitCode = 1;
  } else {
    console.log(`Prebuilds match the native inputs (${Object.keys(artifacts).length} tuples)`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
