import { fileURLToPath } from 'node:url';
import { loadNativeFrom, resolveNativeExecutableFrom } from '../runtime/host-native.mjs';

export { hostRuntime, supportedTuple } from '../runtime/host-native.mjs';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));

export function loadNative({ root = packageRoot, runtime, artifactDirectory = 'prebuilds' } = {}) {
  return loadNativeFrom({ root, runtime, artifactDirectory });
}

export function resolveNativeExecutable(id, { root = packageRoot, runtime, artifactDirectory = 'prebuilds' } = {}) {
  return resolveNativeExecutableFrom(id, { root, runtime, artifactDirectory });
}
