import { fileURLToPath } from 'node:url';
import * as hostNative from '../runtime/host-native.mjs';

export { FdHandle, hostRuntime, supportedTuple } from '../runtime/host-native.mjs';

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));

export function loadNative({ root = packageRoot, runtime, artifactDirectory = 'prebuilds' } = {}) {
  return hostNative.loadNativeFrom({ root, runtime, artifactDirectory });
}

export function resolveNativeExecutable(id, { root = packageRoot, runtime, artifactDirectory = 'prebuilds' } = {}) {
  return hostNative.resolveNativeExecutableFrom(id, { root, runtime, artifactDirectory });
}

function libraryNativeOptions(options) {
  return {
    platform: options?.platform,
    io: options?.io,
    get native() { return options?.native ?? loadNative(); },
  };
}

export function openNoFollowSync(filename, flags, mode, options) {
  return hostNative.openNoFollowSync(filename, flags, mode, libraryNativeOptions(options));
}

export function openNoFollow(filename, flags, mode, options) {
  return hostNative.openNoFollow(filename, flags, mode, libraryNativeOptions(options));
}

export function fstatIdentity(fd, options) {
  return hostNative.fstatIdentity(fd, libraryNativeOptions(options));
}
