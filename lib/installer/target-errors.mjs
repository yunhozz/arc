export class TargetConfigurationError extends Error{constructor(message,options){super(message,options);this.name='TargetConfigurationError';this.code='ARC_TARGET_CONFIGURATION';}}
export const FILE_IN_USE_CODE='ARC_INSTALL_FILE_IN_USE';
export const fileInUseMessage=path=>`File in use: ${path}. Close the program using it and run again.`;
// A planning read of a file another program holds: still a configuration error to its callers.
export class TargetFileInUseError extends TargetConfigurationError{constructor(path,cause){super(fileInUseMessage(path),{cause});this.code=FILE_IN_USE_CODE;this.reason='file_in_use';this.path=path;}}
