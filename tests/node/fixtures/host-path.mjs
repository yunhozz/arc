import path from 'node:path';

// Maps a POSIX-style fixture path to an absolute path of the host platform.
export function hostPath(posix) {
  if (process.platform !== 'win32') return posix;
  return path.win32.join('C:\\', ...posix.split('/').filter(Boolean));
}
