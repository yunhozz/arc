import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as native from '../../lib/safe-fs/native.mjs';

const windows = {skip: process.platform !== 'win32'};
const root = fileURLToPath(new URL('../../', import.meta.url));

function launch(t, args, {launcher = native.resolveNativeExecutable('arc-launcher'), cwd} = {}) {
  const child = spawn(launcher, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const done = new Promise(resolve => {
    const timer = setTimeout(() => { child.kill(); resolve({error: new Error('Launcher timed out')}); }, 20000);
    child.once('error', error => { clearTimeout(timer); resolve({error}); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolve({code, signal, stdout, stderr}); });
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await done;
  });
  return {child, done, stdout: () => stdout};
}

function launchNode(t, code, {jobName = native.createJobName(), noWindow = false, args = []} = {}) {
  const invocation = native.launcherInvocation({
    launcher: native.resolveNativeExecutable('arc-launcher'),
    jobName, noWindow, file: process.execPath, args: ['-e', code, '--', ...args],
  });
  return launch(t, invocation.args);
}

async function exited(run, code) {
  const result = await run.done;
  if (result.error) throw result.error;
  assert.equal(result.code, code, result.stderr || result.signal);
  return result.stdout.trim();
}

async function waitFor(check) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const result = check();
    if (result) return result;
    await delay(50);
  }
  assert.fail('Timed out waiting for process or Job state');
}

test('job names follow the spec pattern', () => {
  assert.equal(typeof native.createJobName, 'function');
  assert.match(native.createJobName({dispatchId: 'abcdef1234'}), /^Local\\arc-job-abcdef12-[0-9a-f]{16}$/);
  assert.match(native.createJobName(), /^Local\\arc-job-mcp-[0-9a-f]{16}$/);
});

test('launcherInvocation orders flags before the separator', () => {
  assert.equal(typeof native.launcherInvocation, 'function');
  assert.deepEqual(native.launcherInvocation({
    launcher: 'launcher', jobName: 'job', noWindow: true, file: 'node', args: ['--job', ''],
  }), {file: 'launcher', args: ['--job', 'job', '--no-window', '--', 'node', '--job', '']});
  assert.deepEqual(native.launcherInvocation({launcher: 'launcher', jobName: 'job', file: 'node'}),
    {file: 'launcher', args: ['--job', 'job', '--', 'node']});
});

test('posix job functions are unsupported', {skip: process.platform === 'win32'}, () => {
  for (const name of ['processTable', 'jobOpen', 'jobTerminate', 'jobProcessIds']) {
    assert.equal(typeof native[name], 'function');
    assert.throws(() => native[name]('unused'), {code: 'ARC_UNSUPPORTED_RUNTIME'});
  }
});

test('win32 launcher accepts --job and --no-window in either order before --', windows, async t => {
  const args = ['with space', 'embedded"quote', 'space and trailing\\', '', 'slashes\\\\"quote', '--job'];
  for (const noWindowFirst of [false, true]) {
    const job = ['--job', native.createJobName()];
    const flags = noWindowFirst ? ['--no-window', ...job] : [...job, '--no-window'];
    const run = launch(t, [...flags, '--', process.execPath,
      '-e', 'console.log(JSON.stringify(process.argv.slice(1))); process.exitCode = 7', '--', ...args]);
    assert.deepEqual(JSON.parse(await exited(run, 7)), args);
  }
});

test('win32 launcher returns the target exit code', windows, async t => {
  await exited(launchNode(t, 'process.exit(7)'), 7);
});

test('win32 launcher distinguishes usage and spawn failures', windows, async t => {
  await exited(launch(t, ['--no-window']), 0xA4C1);
  const directory = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-job-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const jobName = native.createJobName();
  await exited(launch(t, ['--job', jobName, '--', path.join(directory, 'missing.exe')]), 0xA4C2);
  assert.throws(() => native.jobOpen(jobName), {code: 'ENOENT'});
});

for (const suffix of ['.cmd', '.bat', '.CMD', '.BAT', '.cmd.', '.bat ']) {
  test(`win32 launcher refuses ${JSON.stringify(suffix)} without running the script`, windows, async t => {
    const directory = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-job-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const marker = path.join(directory, 'ran.txt');
    const file = path.join(directory, 'target' + suffix);
    fs.writeFileSync(file.trimEnd().replace(/\.$/, ''), '@echo off\r\necho ran>"%~dp0ran.txt"\r\n');
    const result = await launch(t, ['--job', native.createJobName(), '--', file]).done;
    if (result.error) throw result.error;
    assert.deepEqual({ code: result.code, ran: fs.existsSync(marker) },
      { code: 0xA4C1, ran: false }, result.stderr || result.signal);
  });
}

for (const ending of ['.', ' ']) {
  test(`win32 launcher refuses an executable with trailing ${JSON.stringify(ending)}`, windows, async t => {
    await exited(launch(t, ['--job', native.createJobName(), '--',
      process.execPath + ending, '-e', 'process.exit(7)']), 0xA4C1);
  });
}

test('win32 launcher accepts an uppercase .EXE extension', windows, async t => {
  assert.match(process.execPath, /\.exe$/i);
  const file = process.execPath.replace(/\.exe$/i, '.EXE');
  await exited(launch(t, ['--job', native.createJobName(), '--', file, '-e', 'process.exit(7)']), 7);
});

test('win32 closing the launcher kills the whole job', windows, async t => {
  const jobName = native.createJobName();
  const run = launchNode(t, `
    const {spawn} = require('node:child_process');
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 25000)'], {stdio: 'ignore'});
    child.on('spawn', () => console.log(JSON.stringify([process.pid, child.pid])));
    setTimeout(() => child.kill(), 20000);
  `, {jobName});
  const pids = await waitFor(() => run.stdout().includes('\n') && JSON.parse(run.stdout().trim()));
  await waitFor(() => pids.every(pid => native.processTable().some(entry => entry.pid === pid)));
  assert.ok(run.child.kill());
  await run.done;
  assert.throws(() => native.jobOpen(jobName), {code: 'ENOENT'});
  await waitFor(() => pids.every(pid => !native.processTable().some(entry => entry.pid === pid)));
});

test('win32 duplicate job name exits 0xA4C0', windows, async t => {
  const jobName = native.createJobName();
  const active = launchNode(t, 'console.log("ready"); setTimeout(() => {}, 25000)', {jobName});
  await waitFor(() => active.stdout().includes('ready'));
  await exited(launchNode(t, 'process.exit(7)', {jobName}), 0xA4C0);
});

test('win32 jobProcessIds lists members and jobTerminate empties them', windows, async t => {
  const jobName = native.createJobName();
  const run = launchNode(t, 'console.log(process.pid); setTimeout(() => {}, 25000)', {jobName});
  const pid = await waitFor(() => run.stdout().includes('\n') && Number(run.stdout().trim()));
  const job = native.jobOpen(jobName);
  try {
    assert.ok(native.jobProcessIds(job).includes(pid));
  } finally {
    assert.equal(native.jobTerminate(job), undefined);
  }
  await exited(run, 1);
  await waitFor(() => native.jobProcessIds(job).length === 0);
});

test('win32 processTable reports own processes with ownerSid', windows, () => {
  const entry = native.processTable().find(({pid}) => pid === process.pid);
  assert.ok(entry);
  assert.equal(entry.ppid, process.ppid);
  assert.equal(entry.ownerSid, native.loadNative().currentUserSid());
  assert.match(entry.startTime, /^\d+$/);
  assert.equal('pgid' in entry, false);
});

test('win32 processTable retains System and rows without creation times', windows, () => {
  const entries = native.processTable();
  assert.ok(entries.some(({pid}) => pid === 4));
  for (const {startTime, ownerSid} of entries) {
    if (startTime === null) assert.equal(ownerSid, null);
    else assert.match(startTime, /^\d+$/);
  }
});

test('win32 no-window child has no console window', windows, async t => {
  assert.equal(await exited(launchNode(t, 'console.log(process.stdout.isTTY === undefined)', {
    noWindow: true,
  }), 0), 'true');
});

// A copy of the launcher in a folder of its own, where it looks for launcher.args (J93).
function launcherCopy(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arc-args-'));
  t.after(() => fs.rmSync(base, {recursive: true, force: true, maxRetries: 10, retryDelay: 200}));
  const directory = path.join(base, "l 한글 %TEMP% 'q'");
  const cwd = path.join(base, 'cwd');
  fs.mkdirSync(directory);
  fs.mkdirSync(cwd);
  const launcher = path.join(directory, 'arc-launcher.exe');
  fs.copyFileSync(native.resolveNativeExecutable('arc-launcher'), launcher);
  const argsFile = path.join(directory, 'launcher.args');
  return {directory, cwd, argsFile, run: (args = []) => launch(t, args, {launcher, cwd})};
}

const argsText = (code, jobName = native.createJobName()) =>
  `--job ${jobName} --no-window -- "${process.execPath}" -e process.exit(${code})`;
const utf16 = text => Buffer.from(text, 'utf16le');

test('win32 launcher without arguments runs launcher.args beside itself', windows, async t => {
  const copy = launcherCopy(t);
  const script = path.join(copy.directory, "script 한글 %TEMP% 'q'.cjs");
  fs.writeFileSync(script, 'console.log(JSON.stringify(process.argv.slice(2))); process.exitCode = 7;');
  const args = ['with space', '한글', '%TEMP%', "'q'", 'trailing\\'];
  const jobName = native.createJobName();
  fs.writeFileSync(copy.argsFile, utf16(`--job ${jobName} --no-window -- "${process.execPath}" "${script}" `
    + '"with space" 한글 %TEMP% \'q\' trailing\\'));
  fs.writeFileSync(path.join(copy.cwd, 'launcher.args'), utf16(argsText(9)));
  assert.deepEqual(JSON.parse(await exited(copy.run(), 7)), args);
});

test('win32 launcher does not look for launcher.args in the working folder', windows, async t => {
  const copy = launcherCopy(t);
  fs.writeFileSync(path.join(copy.cwd, 'launcher.args'), utf16(argsText(9)));
  await exited(copy.run(), 0xA4C1);
});

test('win32 launcher accepts 32766 characters in launcher.args and refuses 32767', windows, async t => {
  const copy = launcherCopy(t);
  fs.writeFileSync(copy.argsFile, utf16(argsText(7).padEnd(32766, ' ')));
  await exited(copy.run(), 7);
  fs.writeFileSync(copy.argsFile, utf16(argsText(7).padEnd(32767, ' ')));
  await exited(copy.run(), 0xA4C1);
});

for (const [name, bytes] of [
  ['an empty file', Buffer.alloc(0)],
  ['an odd size', Buffer.concat([utf16(argsText(7)), Buffer.from(' ')])],
  ['a NUL in the middle', utf16(argsText(7) + '\0 tail')],
  ['only spaces', utf16('   ')],
]) {
  test(`win32 launcher refuses launcher.args with ${name}`, windows, async t => {
    const copy = launcherCopy(t);
    fs.writeFileSync(copy.argsFile, bytes);
    await exited(copy.run(), 0xA4C1);
  });
}

test('win32 launcher refuses a launcher.args that is a folder or a link', windows, async t => {
  const copy = launcherCopy(t);
  fs.mkdirSync(copy.argsFile);
  await exited(copy.run(), 0xA4C1);
  fs.rmdirSync(copy.argsFile);
  const target = path.join(copy.directory, 'target.args');
  fs.writeFileSync(target, utf16(argsText(7)));
  try {
    fs.symlinkSync(target, copy.argsFile, 'file');
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.diagnostic('file link not checked: creating it needs Developer Mode or administrator rights');
    return;
  }
  await exited(copy.run(), 0xA4C1);
});

test('win32 launcher does not read launcher.args when it has arguments', windows, async t => {
  const copy = launcherCopy(t);
  fs.writeFileSync(copy.argsFile, utf16(argsText(9)));
  await exited(copy.run(['--job', native.createJobName(), '--', process.execPath, '-e', 'process.exit(7)']), 7);
  await exited(copy.run(['--no-window']), 0xA4C1);
});

test('win32 resolveNativeExecutable returns the built launcher', windows, () => {
  const launcher = native.resolveNativeExecutable('arc-launcher');
  assert.equal(launcher, path.join(root, 'prebuilds', 'win32-x64', 'arc-launcher.exe'));
  const index = JSON.parse(fs.readFileSync(path.join(root, 'prebuilds', 'index.json'), 'utf8'));
  const record = index.artifacts['win32-x64'].executables['arc-launcher'];
  assert.equal(record.file, 'arc-launcher.exe');
  assert.equal(createHash('sha256').update(fs.readFileSync(launcher)).digest('hex'), record.sha256);
});
