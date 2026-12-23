import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const inputs = ['native/binding.c', 'native/binding_win.c', 'native/launcher_win.c', 'native/sandbox_linux.c', 'native/binding.gyp', 'scripts/build-native.mjs', 'scripts/native-input-digest.mjs', 'package-lock.json'];

function content(root, name) {
  const bytes = fs.readFileSync(path.join(root, name));
  if (name !== 'package-lock.json') return bytes;
  // A release bumps only the ARC version, which must not mark the committed prebuilds stale.
  const lock = JSON.parse(bytes);
  delete lock.version;
  delete lock.packages[''].version;
  return JSON.stringify(lock);
}

export function nativeInputDigest(root) {
  const digest = crypto.createHash('sha256');
  for (const name of inputs) digest.update(name).update('\0').update(content(root, name)).update('\0');
  return digest.digest('hex');
}
