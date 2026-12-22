import * as model from '../runtime/host-path.mjs';
import { TargetConfigurationError } from '../installer/target-errors.mjs';

export { hostSep, hostSepFor, joinHostPath } from '../runtime/host-path.mjs';

function translateUnsafePath(check, args) {
  try {
    return check(...args);
  } catch (cause) {
    if (cause?.code !== 'ARC_UNSAFE_HOST_PATH') throw cause;
    throw new TargetConfigurationError(cause.message, { cause });
  }
}

export const assertHostComponent = (...args) => translateUnsafePath(model.assertHostComponent, args);
export const splitHostPath = (...args) => translateUnsafePath(model.splitHostPath, args);
export const isWithinHostPath = (...args) => translateUnsafePath(model.isWithinHostPath, args);
export const isHostRoot = (...args) => translateUnsafePath(model.isHostRoot, args);
