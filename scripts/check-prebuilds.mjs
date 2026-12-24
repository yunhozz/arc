import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {nativeInputDigest} from './native-input-digest.mjs';

const required = ['darwin-arm64', 'darwin-x64', 'linux-arm64-gnu', 'linux-x64-gnu', 'win32-x64'];

function records(root) {
  try {
    const {artifacts} = JSON.parse(fs.readFileSync(path.join(root, 'prebuilds/index.json'), 'utf8'));
    if (!artifacts || typeof artifacts !== 'object' || Array.isArray(artifacts)) throw new Error('artifacts is not an object');
    return artifacts;
  } catch (error) {
    throw new Error(`Cannot read prebuilds/index.json: ${error.message}`, {cause: error});
  }
}

try {
  const {values} = parseArgs({options: {root: {type: 'string'}}});
  const root = path.resolve(values.root ?? fileURLToPath(new URL('../', import.meta.url)));
  const artifacts = records(root);
  const expected = nativeInputDigest(root);
  const stale = Object.keys(artifacts).filter(name => artifacts[name]?.nativeInputDigest !== expected).sort();
  const missing = required.filter(name => !Object.hasOwn(artifacts, name));
  if (stale.length || missing.length) {
    if (stale.length) console.error(`Stale prebuilds: ${stale.join(', ')}`);
    if (missing.length) console.error(`Missing prebuild records: ${missing.join(', ')}`);
    console.error('Rebuild all 5 tuples with the "Native installer prebuilds" workflow and commit them together.');
    process.exitCode = 1;
  } else {
    console.log(`Prebuilds match the native inputs (${Object.keys(artifacts).length} tuples)`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
