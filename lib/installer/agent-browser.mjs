import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {isDeepStrictEqual} from 'node:util';
import {hostRuntime} from '../safe-fs/native.mjs';

export const agentBrowserRecordPath = userHome => path.join(userHome, '.arc', 'agent-browser.json');

function resolvePackageFrom(anchor, request) {
 const require = createRequire(anchor);
 const from = path.dirname(anchor);
 for (const directory of require.resolve.paths(request)) {
  // Only use node_modules belonging to the anchor or its ancestors.
  const relative = path.relative(path.dirname(directory), from);
  if (path.basename(directory) !== 'node_modules' || relative === '..' ||
      relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
  try {
   return require.resolve(path.join(directory, request));
  } catch (error) {
   if (error.code !== 'MODULE_NOT_FOUND') throw error;
  }
 }
 return null;
}

export function resolveAgentBrowser({packageRoot, runtime = hostRuntime()}) {
 const {platform, arch, glibc} = runtime;
 if (!['arm64', 'x64'].includes(arch)) return null;
 const tuple = platform === 'darwin' ? `darwin-${arch}` :
  platform === 'linux' && glibc ? `linux-${arch}-gnu` : null;
 if (!tuple) return null;

 try {
  const wrapper = resolvePackageFrom(path.resolve(packageRoot, 'package.json'), 'agent-browser/package.json');
  if (!wrapper) return null;
  const platformPackage = resolvePackageFrom(wrapper, `@agent-browser/cli-${tuple}/package.json`);
  if (!platformPackage) return null;
  const executable = fs.realpathSync(path.join(path.dirname(platformPackage), 'bin/agent-browser'));
  if (!fs.statSync(executable).isFile()) return null;
  fs.accessSync(executable, fs.constants.X_OK);
  const {version} = JSON.parse(fs.readFileSync(wrapper, 'utf8'));
  if (typeof version !== 'string' || !version) return null;
  const sha256 = 'sha256:' + createHash('sha256').update(fs.readFileSync(executable)).digest('hex');
  return {version, executable, sha256};
 } catch {
  return null;
 }
}

function isCurrentRecord(filename, expected) {
 const stat = fs.lstatSync(filename, {throwIfNoEntry: false});
 if (!stat?.isFile() || (stat.mode & 0o777) !== 0o600) return false;
 try {
  const {recordedAt, ...current} = JSON.parse(fs.readFileSync(filename, 'utf8'));
  return typeof recordedAt === 'string' && Number.isFinite(Date.parse(recordedAt)) &&
   isDeepStrictEqual(current, expected);
 } catch (error) {
  if (error instanceof SyntaxError || error instanceof TypeError || error.code === 'ENOENT') return false;
  throw error;
 }
}

function writeRecord(filename, record) {
 const temporary = filename + '.' + randomUUID() + '.tmp';
 const fd = fs.openSync(temporary, 'wx', 0o600);
 try {
  try {
   fs.fchmodSync(fd, 0o600);
   fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\n');
  } finally {
   fs.closeSync(fd);
  }
  fs.renameSync(temporary, filename);
 } finally {
  fs.rmSync(temporary, {force: true});
 }
}

export function syncAgentBrowserRecord({userHome, program, now = Date.now()}) {
 const filename = agentBrowserRecordPath(userHome);
 const result = (status, reason = null) => ({status, path: filename, reason});
 const directory = path.dirname(filename);
 try {
  if (program) fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  const parent = fs.lstatSync(directory, {throwIfNoEntry: false});
  if (!parent && !program) return result('absent');
  if (!parent?.isDirectory()) return result('failed', 'Record parent must be a directory');
  if (!program) {
   try {
    fs.unlinkSync(filename);
    return result('removed');
   } catch (error) {
    if (error.code === 'ENOENT') return result('absent');
    throw error;
   }
  }

  const {version, executable, sha256} = program;
  const expected = {schema: 1, version, executable, sha256};
  if (isCurrentRecord(filename, expected)) return result('unchanged');
  writeRecord(filename, {...expected, recordedAt: new Date(now).toISOString()});
  return result('written');
 } catch (error) {
  return result('failed', error.message);
 }
}
