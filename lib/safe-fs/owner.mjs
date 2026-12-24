import * as hostNative from '../runtime/host-native.mjs';
import { descriptorOf } from './index.mjs';
import { loadNative } from './native.mjs';

function descriptor(fdOrHandle) {
  return typeof fdOrHandle === 'number' ? { fd: fdOrHandle } : descriptorOf(fdOrHandle);
}

function ownerOptions(options, native) {
  return {
    platform: options?.platform,
    real: options?.real,
    get native() { return options?.native ?? native ?? loadNative(); },
  };
}

export function currentOwner(options) {
  return hostNative.currentOwner(ownerOptions(options));
}

export function isOwnedByCurrentUser(fdOrHandle, options) {
  const { fd, native } = descriptor(fdOrHandle);
  return hostNative.isOwnedByCurrentUser(fd, ownerOptions(options, native));
}

export function setPrivate(fdOrHandle, mode, options) {
  const { fd, native } = descriptor(fdOrHandle);
  hostNative.setPrivate(fd, mode, ownerOptions(options, native));
}

export function aclDigest(fdOrHandle, options) {
  const { fd, native } = descriptor(fdOrHandle);
  return hostNative.aclDigest(fd, ownerOptions(options, native));
}

export function copySecurity(source, destination, options) {
  const src = descriptor(source);
  const dst = descriptor(destination);
  hostNative.copySecurity(src.fd, dst.fd, ownerOptions(options, src.native ?? dst.native));
}
