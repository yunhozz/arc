declare module '*/lib/safe-fs/private-dir.mjs' {
  export function ensurePrivateDirectory(absolute: string): void;
  export function writePrivateFileAtomic(directory: string, name: string, bytes: Uint8Array): void;
  export function renameInDirectory(directory: string, from: string, to: string): void;
}
