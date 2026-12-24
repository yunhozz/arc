import {existsSync} from 'node:fs';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';

/** PATH entries every fixture needs besides its own bin directory: the system tools on POSIX, Node, git and the Windows system directories on win32. */
export const SYSTEM_PATH = WINDOWS ? windowsSystemPath() : `/usr/bin${path.delimiter}/bin`;

function windowsSystemPath() {
  const system = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows';
  const tools = (process.env.PATH ?? '').split(path.delimiter).filter(dir => dir && path.win32.isAbsolute(dir) && existsSync(path.join(dir, 'git.exe')));
  return [...new Set([path.dirname(process.execPath), ...tools, path.join(system, 'System32'), system])].join(path.delimiter);
}

/** Variables a Windows child needs to start at all (CreateProcess, git and Node read them); empty on POSIX. */
export const WINDOWS_BASE_ENV = Object.fromEntries(WINDOWS
  ? ['SystemRoot', 'windir', 'SystemDrive', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'ProgramData', 'ProgramFiles', 'LOCALAPPDATA', 'APPDATA']
    .filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]])
  : []);
