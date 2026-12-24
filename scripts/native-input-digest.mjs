import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const inputs = ['native/binding.c', 'native/binding_win.c', 'native/launcher_win.c', 'native/sandbox_linux.c', 'native/binding.gyp', 'scripts/build-native.mjs', 'scripts/native-input-digest.mjs', 'package-lock.json'];

function content(root, name) {
  try {
    const bytes = fs.readFileSync(path.join(root, name));
    if (name !== 'package-lock.json') return bytes;
    // Only node-gyp takes part in the build, so other lock changes must not mark the committed prebuilds stale.
    const entry = JSON.parse(bytes).packages?.['node_modules/node-gyp'];
    if (!entry) throw new Error('the node_modules/node-gyp entry is missing');
    return JSON.stringify(entry);
  } catch (error) {
    throw new Error(`Cannot read ${name}: ${error.message}`, {cause: error});
  }
}

export function nativeInputDigest(root) {
  const digest = crypto.createHash('sha256');
  for (const name of inputs) digest.update(name).update('\0').update(content(root, name)).update('\0');
  return digest.digest('hex');
}
