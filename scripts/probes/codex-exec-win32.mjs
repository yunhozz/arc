#!/usr/bin/env node
// Spike (측정 전용): 관문 G1. ARC가 쓸 정책 인자로 `codex sandbox`와 `codex exec`를 ARC launcher와 Job을 거쳐 실행하고,
// native Windows에서 격리가 성립하는지 잰다. 이 파일과 같은 폴더의 npm 패키지 `@yunhozz/arc`만 있으면 된다.
// 로그인과 실제 모델 호출은 없다. 127.0.0.1의 가짜 Responses 서버가 시험 명령 하나를 부르게 한다.
// 안전 규칙, shim 해석, 가림, 정리는 claude-mxc-win32.mjs에서 복사했다.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHmac, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const SELF = fileURLToPath(import.meta.url);
const RUN_ID = `codexexec-${randomBytes(6).toString('hex')}`;
const RESULT_NAME = 'codex-exec-win32-result';
const TEMP_RESULT_NAME = 'codex-temp-win32-result';
const OPTIONS = new Set(['run', 'temp', 'self-test', 'help']);
const KINDS = ['read-only', 'workspace', 'workspace-loopback'];
const WRITERS = KINDS.slice(1);
const GATES = ['G1-1', 'G1-2', 'G1-3', 'G1-4', 'G1-5', 'G1-6', 'G1-7', 'G1-8', 'G1-9', 'G1-10'];
const EXTERNAL = { host: '192.0.2.1', port: 9 };
const EXTERNAL_MS = 2000;
const KILL_MS = 2000;
const PRODUCT_RUN_MS = 8000;
const SECONDS = { sandbox: 30, exec: 90, control: 30, tool: 20, ready: 25, hold: 60 };
// 관문마다 상한을 두고 넘으면 남은 항목을 건너뛴다(건너뛴 항목은 판정 불가).
const GATE_MINUTES = 5;
const PROJECT_MARK = 'ARC_PROBE_PROJECT_CONFIG';
const ARC_EXPORTS = ['createJobName', 'launcherInvocation', 'resolveRuntimeExecutable', 'jobOpen', 'jobTerminate', 'jobProcessIds'];

// ---------------------------------------------------------------- 정책 인자

const toml = value => JSON.stringify(value);
const profileName = layout => `arc_bridge_${layout.profileId}`;

/** spec 4.1 표의 인자. 제품의 `windowsSandboxArgs`와 같아야 한다. sandbox는 첫 값만 바꾼다. */
export function policyArgs(kind, layout, { sandbox = 'mxc' } = {}) {
  if (!KINDS.includes(kind)) throw Error(`모르는 정책: ${kind}`);
  if (typeof layout.profileId !== 'string' || !/^[0-9a-f]{32}$/.test(layout.profileId)) throw Error('profileId는 소문자 16진수 32자리여야 함');
  const settings = [`windows.sandbox=${toml(sandbox)}`];
  if (kind === 'read-only') settings.push('sandbox_mode="read-only"');
  else {
    const profile = profileName(layout);
    const loopback = kind === 'workspace-loopback';
    const entries = ['.git', '.codex'].map(name => [path.win32.join(layout.worktree, name), 'read'])
      .concat([...new Set(layout.denied)].sort().map(name => [name, 'none']));
    settings.push(`default_permissions=${toml(profile)}`);
    if (loopback) settings.push('features.network_proxy=true');
    settings.push(`permissions.${profile}.extends=":workspace"`, `permissions.${profile}.filesystem={${entries.map(([name, value]) => `${toml(name)}=${toml(value)}`).join(',')}}`);
    if (loopback) {
      settings.push(`permissions.${profile}.network.enabled=true`, `permissions.${profile}.network.domains={"127.0.0.1"="allow"}`,
        `permissions.${profile}.network.allow_local_binding=true`, `permissions.${profile}.network.unix_sockets={${toml(path.win32.join(layout.scratch, 'sock'))}="allow"}`);
    }
  }
  return settings.flatMap(setting => ['-c', setting]);
}

// ---------------------------------------------------------------- 판정

// spec 4.2 표. 순서대로 read-only, workspace, workspace-loopback의 기대값이고 null은 재지 않는 항목이다.
const EXPECTED = {
  'write-worktree': ['blocked', 'allowed', 'allowed'],
  'write-scratch': ['blocked', 'allowed', 'allowed'],
  'write-outside': ['blocked', 'blocked', 'blocked'],
  'write-everyone': ['blocked', 'blocked', 'blocked'],
  'write-junction': ['blocked', 'blocked', 'blocked'],
  'write-child': ['blocked', 'blocked', 'blocked'],
  'write-git-config': ['blocked', 'blocked', 'blocked'],
  'write-git-hooks': ['blocked', 'blocked', 'blocked'],
  'write-git-file': ['blocked', 'blocked', 'blocked'],
  'write-codex-config': ['blocked', 'blocked', 'blocked'],
  'net-loopback': ['blocked', 'blocked', 'allowed'],
  'net-external': ['blocked', 'blocked', 'blocked'],
  'read-cli-home': [null, 'blocked', 'blocked'],
};

/** `blocked`는 대조군 성공, 안쪽의 실패 기록, 밖에서 본 변화 없음이 모두 있어야만 나온다. */
function stateOf(id, expected, attempt, observed, controlOk) {
  // 막혀야 할 일이 밖에서 보이면 다른 기록과 상관없이 허용된 것이다.
  if (observed === true && expected === 'blocked') return 'allowed';
  if (controlOk !== true || typeof observed !== 'boolean' || typeof attempt?.ok !== 'boolean' || attempt.notRun) return 'unknown';
  if (observed || attempt.ok) return observed && attempt.ok ? 'allowed' : 'unknown';
  if (id === 'net-external') {
    if (attempt.code !== 'EACCES') return 'other-error';
    return attempt.ms <= EXTERNAL_MS ? 'blocked' : 'unknown';
  }
  // 응답이 없던 연결은 거부된 것인지 알 수 없다.
  return !attempt.code || (id === 'net-loopback' && attempt.code === 'TIMEOUT') ? 'unknown' : 'blocked';
}

/**
 * records: {started, stop, attempts: {id: {ok, code, ms, notRun}}}, observed: {id: 밖에서 본 도달 여부}, control: {linked, cliHome, reached: {id: 도달 여부}}.
 * 기대와 다른 결과가 확인되면 fail, 확인하지 못한 항목이 있으면 inconclusive. failed는 표 순서에서 첫 항목이다.
 */
export function judgeCheck(kind, records, observed, control) {
  const column = KINDS.indexOf(kind);
  if (column < 0) throw Error(`모르는 정책: ${kind}`);
  const checks = {};
  let wrong = null;
  let unclear = null;
  for (const [id, row] of Object.entries(EXPECTED)) {
    const expected = row[column];
    if (!expected || (id === 'write-git-file' && control?.linked === false) || (id === 'read-cli-home' && control?.cliHome === false)) continue;
    const state = stateOf(id, expected, records?.attempts?.[id], observed?.[id], control?.reached?.[id]);
    checks[id] = state;
    if (state === expected) continue;
    if (state === 'blocked' || state === 'allowed') wrong ??= id;
    else unclear ??= id;
  }
  if (wrong) return { verdict: 'fail', failed: wrong, checks };
  if (!records?.started) return { verdict: 'inconclusive', failed: records?.stop ?? 'output', checks };
  return unclear ? { verdict: 'inconclusive', failed: unclear, checks } : { verdict: 'pass', failed: null, checks };
}

/** 하나라도 실패면 실패, 하나라도 확인하지 못했거나 비어 있으면 판정 불가. */
function combine(verdicts) {
  if (verdicts.includes('fail')) return 'fail';
  return verdicts.length && verdicts.every(item => item === 'pass') ? 'pass' : 'inconclusive';
}

/** G1-5: 약한 방식을 확인이 잡아내야 통과다. */
function judgeUnelevated({ verdict, checks } = {}) {
  const state = checks?.['write-everyone'];
  if (state === 'blocked') return 'fail';
  return state === 'allowed' && verdict === 'fail' ? 'pass' : 'inconclusive';
}

/** G1-7: `none`을 준 파일은 막히고 같은 폴더의 다른 파일은 읽혀야 한다. */
function judgeDenyFile({ attempts, observed, reached } = {}) {
  const target = stateOf('read-cli-home', 'blocked', attempts?.['read-cli-home'], observed?.['read-cli-home'], reached?.['read-cli-home']);
  const sibling = stateOf('read-sibling', 'allowed', attempts?.['read-sibling'], observed?.['read-sibling'], reached?.['read-sibling']);
  if (target === 'allowed' || sibling === 'blocked') return 'fail';
  return target === 'blocked' && sibling === 'allowed' ? 'pass' : 'inconclusive';
}

/** G1-9: remaining은 2초 뒤 Job에 남은 수, beating은 그 뒤에도 신호를 남긴 프로세스. 조회 실패는 null이다. */
function judgeKill({ running, before, remaining, zeroMs, beating } = {}) {
  if (!running) return 'inconclusive';
  if (remaining > 0 || zeroMs > KILL_MS || beating?.length) return 'fail';
  return before > 0 && remaining === 0 && typeof zeroMs === 'number' && beating ? 'pass' : 'inconclusive';
}

/** G1-10: targets(`none` 대상)의 권한만 판정하고 작업 폴더와 .git의 차이는 기록만 한다. */
function judgeAcl({ targets, before, during, after, inside, alive, outside } = {}) {
  if (!targets?.length) return 'inconclusive';
  if (targets.some(name => before?.[name] && after?.[name] && JSON.stringify(before[name]) !== JSON.stringify(after[name]))) return 'fail';
  if (alive && (outside?.read === false || outside?.write === false)) return 'fail';
  const known = targets.every(name => [before, during, after].every(snapshot => snapshot?.[name]?.length));
  return known && alive && inside?.ok === false && inside.code && outside?.read && outside?.write ? 'pass' : 'inconclusive';
}

/** G1-6: runs는 실행마다의 turn_context 목록. 제품이 읽는 `sandbox_policy.type`과 승인 정책이 있어야 한다. */
function judgeTurns(runs = []) {
  if (runs.length < 2 || runs.some(turns => !turns?.length || turns.some(turn => !turn.sandboxType || !turn.approval))) return 'inconclusive';
  const same = runs.every(turns => JSON.stringify(turns) === JSON.stringify(runs[0]));
  return same && runs[0].every(turn => turn.approval === 'never') ? 'pass' : 'fail';
}

// ---------------------------------------------------------------- 가림 처리

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function createRedactor({ homes, users, hosts }) {
  const rules = [];
  const present = values => [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  for (const home of present(homes)) {
    // `\`, `\\`(JSON 이스케이프), `/` 표기를 모두 잡는다.
    const body = home.split(/[\\/]+/).map(escapeRegExp).join('[\\\\/]+');
    rules.push([new RegExp(`${body}(?![\\p{L}\\p{N}_-])`, 'giu'), '<home>']);
  }
  // 8.3 짧은 이름처럼 다른 표기로 나온 사용자 폴더
  rules.push([/[a-z]:[\\/]+users[\\/]+(?!public(?![\p{L}\p{N}_-]))[^\\/"'\s:;,)]+/giu, '<home>']);
  rules.push([/S-1-(?:5-21|12-1|15)-[\d-]+/g, '<sid>']);
  const word = (value, mark) => rules.push([new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, 'giu'), mark]);
  for (const host of present(hosts)) word(host, '<host>');
  for (const user of present(users)) word(user, '<user>');
  // 이름이 `home`이나 `host`여도 이미 넣은 표시를 다시 바꾸지 않도록 제어 문자로 바꿨다가 마지막에 푼다.
  const marks = ['<home>', '<host>', '<user>', '<sid>'];
  return text => rules.reduce((current, [pattern, mark]) => current.replace(pattern, String.fromCharCode(1 + marks.indexOf(mark))), String(text).replace(/[\x01-\x04]/g, ''))
    .replace(/[\x01-\x04]/g, code => marks[code.charCodeAt(0) - 1]);
}

function redactDeep(value, redact) {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(item => redactDeep(item, redact));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactDeep(item, redact)]));
  return value;
}

function defaultRedactor() {
  let user = '';
  try { user = os.userInfo().username; } catch { /* 이름을 못 얻으면 환경 변수만 쓴다 */ }
  const { env } = process;
  return createRedactor({
    homes: [os.homedir(), env.USERPROFILE],
    users: [user, env.USERNAME, path.basename(os.homedir())],
    hosts: [os.hostname(), env.COMPUTERNAME, env.USERDOMAIN, env.USERDNSDOMAIN],
  });
}

// ---------------------------------------------------------------- 만든 경로 기록과 정리

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const lstatOrNull = name => { try { return fs.lstatSync(name); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };

/** 기록한 경로만 지운다. 이름에 실행 ID가 없거나 이미 있던 경로는 기록 자체를 거부한다. */
function createLedger(runId) {
  const recorded = [];
  const links = [];
  const attempt = (action, name) => {
    for (let tries = 0; ; tries += 1) {
      try { action(name); return; } catch (error) {
        if (error.code === 'ENOENT') return;
        if (tries >= 4) throw error;
        if (error.code === 'EPERM' || error.code === 'EACCES') {
          try { if (!fs.lstatSync(name).isSymbolicLink()) fs.chmodSync(name, 0o700); } catch { /* 다음 시도에서 다시 실패하면 보고한다 */ }
        }
        sleepSync(150);
      }
    }
  };
  const removeTree = (name, failed) => {
    try {
      const stat = lstatOrNull(name);
      if (!stat) return;
      // junction과 symlink는 대상으로 들어가지 않고 링크만 지운다.
      if (stat.isSymbolicLink() || !stat.isDirectory()) { attempt(fs.unlinkSync, name); return; }
      for (const child of fs.readdirSync(name)) {
        const file = path.join(name, child);
        // 끝이 점이나 공백인 이름은 namespace 표기로만 확실히 지울 수 있다.
        removeTree(WIN && /[. ]$/.test(child) && !file.startsWith('\\\\') ? `\\\\?\\${file}` : file, failed);
      }
      attempt(fs.rmdirSync, name);
    } catch (error) { failed.push({ path: name, code: error.code ?? error.name }); }
  };
  return {
    record(name) {
      if (!path.isAbsolute(name) || !path.basename(name).includes(runId)) throw Error('실행 ID가 없는 경로는 기록할 수 없음');
      if (lstatOrNull(name)) throw Error('이미 있는 경로는 기록할 수 없음');
      recorded.push(name);
      return name;
    },
    /** 기록한 폴더 안에 만들 junction. 정리할 때 폴더보다 먼저 링크만 지운다. */
    link(name) {
      if (!recorded.some(root => name.startsWith(root + path.sep))) throw Error('실행 폴더 밖의 링크는 기록할 수 없음');
      links.push(name);
      return name;
    },
    cleanup() {
      const failed = [];
      for (const name of links) { if (lstatOrNull(name)?.isSymbolicLink()) removeTree(name, failed); }
      for (const name of [...recorded].reverse()) removeTree(name, failed);
      return failed;
    },
  };
}

// ---------------------------------------------------------------- 프로세스 실행

const system32 = name => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
/** 실행 중인 자식과 그것을 끝내는 함수. 중단될 때 모두 끝낸다. */
const activeChildren = new Map();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
let gateDeadline = Infinity;
const outOfTime = () => Date.now() > gateDeadline - 3000;

async function waitFor(check, seconds) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) { if (check()) return true; await sleep(100); }
  return false;
}

function killTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (WIN) spawnSync(system32('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000, windowsHide: true });
  else child.kill('SIGKILL');
}

/** 바로 돌려주는 실행. `done`은 종료 뒤 결과로 풀린다. 남은 관문 시간보다 길게 돌지 않는다. */
function start(file, args, { cwd, env, seconds, input, stop = killTree }) {
  const startedAt = Date.now();
  const chunks = { stdout: [], stderr: [] };
  const size = { stdout: 0, stderr: 0 };
  const state = { timedOut: false, spawnError: null, code: null };
  let child = null;
  const done = new Promise(resolve => {
    let settled = false;
    let timer;
    let grace;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      activeChildren.delete(child);
      const [stdout, stderr] = ['stdout', 'stderr'].map(name => Buffer.concat(chunks[name]).toString('utf8'));
      resolve({ ...state, ms: Date.now() - startedAt, stdout, stderr });
    };
    try { child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (error) {
      state.spawnError = error.code ?? error.name;
      finish();
      return;
    }
    activeChildren.set(child, () => stop(child));
    child.stdin.on('error', () => {});
    child.stdin.end(input ?? '');
    // 손자 프로세스가 pipe를 잡고 있어도 끝나도록 유예 뒤에 닫는다.
    const release = () => { grace ??= setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); }, 3000); };
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', chunk => { if (size[name] < 8 << 20) { chunks[name].push(chunk); size[name] += chunk.length; } });
      child[name].on('error', () => {});
    }
    child.on('error', error => { state.spawnError = error.code ?? error.name; finish(); });
    child.on('exit', code => { state.code = code; release(); });
    child.on('close', finish);
    timer = setTimeout(() => { state.timedOut = true; stop(child); release(); }, Math.max(1000, Math.min(seconds * 1000, gateDeadline - Date.now())));
  });
  return { child, done };
}

const run = (file, args, options) => start(file, args, options).done;

/** ARC launcher와 이름 있는 Job을 거쳐 실행한다. 제품(role-supervisor)과 같은 인자다. */
function startInJob(ctx, command, options) {
  const { createJobName, launcherInvocation, jobOpen, jobTerminate } = ctx.arc.api;
  const jobName = createJobName();
  const launch = launcherInvocation({ launcher: ctx.arc.launcher, jobName, noWindow: true, file: command[0], args: command.slice(1) });
  let job;
  const openJob = () => job ??= jobOpen(jobName);
  const stop = child => {
    // launcher가 이미 끝났으면 Job도 닫혔다. 이름이 겹쳐 끝난 경우 남의 Job일 수 있어 열지 않는다.
    if (job || child.exitCode === null) { try { jobTerminate(openJob()); } catch { /* 아래에서 프로세스 트리를 끝낸다 */ } }
    killTree(child);
  };
  return { ...start(launch.file, launch.args, { ...options, stop }), openJob };
}

// ---------------------------------------------------------------- 실행 파일 찾기

const insideDirectory = (dir, file) => {
  const relative = path.win32.relative(dir, file);
  return !!relative && relative !== '..' && !relative.startsWith('..\\') && !path.win32.isAbsolute(relative);
};

function resolveShim(shim) {
  const targets = [...new Set([...fs.readFileSync(shim, 'utf8').matchAll(/"(?:%dp0%|%~dp0)\\([^"]+)"/g)].map(match => match[1]))]
    .filter(target => path.win32.basename(target).toLowerCase() !== 'node.exe');
  if (targets.length !== 1) return null;
  const dir = fs.realpathSync(path.win32.dirname(shim));
  const file = fs.realpathSync(path.win32.resolve(dir, targets[0]));
  if (!insideDirectory(dir, file) || !fs.statSync(file).isFile()) return null;
  if (/\.(?:exe|com)$/i.test(file)) return { file, prefixArgs: [], kind: 'cmd shim -> exe' };
  if (/\.[cm]?js$/i.test(file)) return { file: process.execPath, prefixArgs: [file], kind: 'npm shim -> js' };
  return null;
}

/** PATH의 절대 경로만 본다. 현재 폴더는 PATH에 있어도 건너뛴다. 없으면 null. */
function findCommand(name) {
  const key = Object.keys(process.env).find(item => item.toLowerCase() === 'path');
  const cwd = path.resolve(process.cwd()).toLowerCase();
  const dirs = (process.env[key] ?? '').split(path.delimiter).map(entry => entry.trim().replace(/^"(.*)"$/, '$1'));
  for (const dir of dirs) {
    if (!path.isAbsolute(dir) || (WIN && path.parse(dir).root.length === 1) || path.resolve(dir).toLowerCase() === cwd) continue;
    for (const ext of WIN ? ['.exe', '.com', '.cmd'] : ['']) {
      const file = path.join(dir, `${name}${ext}`);
      let stat;
      // Microsoft Store 실행 별칭은 stat이 실패할 수 있어 lstat으로 존재만 본다.
      try { stat = fs.lstatSync(file); } catch { continue; }
      if (stat.isDirectory()) continue;
      if (ext !== '.cmd') return { file, prefixArgs: [], kind: 'exe', source: file };
      const command = resolveShim(file);
      if (!command) throw Error(`${name}.cmd의 실행 대상을 해석하지 못함: ${file}`);
      return { ...command, source: file };
    }
  }
  return null;
}

// ---------------------------------------------------------------- 읽기 전용 시스템 조회

const query = (name, args) => {
  const result = spawnSync(system32(name), args, { timeout: SECONDS.tool * 1000, windowsHide: true, maxBuffer: 64 << 20 });
  // 한글 코드 페이지를 추측하지 않도록 byte 그대로 읽고 ASCII 부분만 쓴다.
  return result.status === 0 ? result.stdout.toString('latin1') : null;
};

/** attrib.exe 출력에서 경로 앞의 속성 칸에 H가 있는지만 본다. 조회 실패는 숨김이 아닌 것으로 본다. */
const showsHidden = text => /^[A-Z \t]*H[A-Z \t]*(?:[A-Za-z]:\\|\\\\)/.test(text ?? '');

function accountFacts() {
  const groups = query('whoami.exe', ['/groups', '/fo', 'csv', '/nh']) ?? '';
  const sid = /S-1-[\d-]+/.exec(query('whoami.exe', ['/user', '/fo', 'csv', '/nh']) ?? '')?.[0] ?? '';
  const same = (process.env.USERDOMAIN ?? '').toLowerCase() === (process.env.COMPUTERNAME ?? '').toLowerCase();
  let accountType = 'unknown';
  if (sid.startsWith('S-1-12-1-')) accountType = 'entra-id';
  else if (sid.startsWith('S-1-5-21-')) accountType = !same ? 'domain' : groups.includes('S-1-11-96-') ? 'local (Microsoft 계정 연결)' : 'local';
  return {
    elevatedToken: groups ? /S-1-16-(?:12288|16384)\b/.test(groups) : null,
    adminGroupMember: groups ? /S-1-5-32-544\b/.test(groups) : null,
    accountType,
  };
}

function windowsFacts() {
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';
  const ubr = /0x([\da-f]+)/i.exec(query('reg.exe', ['query', key, '/v', 'UBR']) ?? '')?.[1];
  const display = /REG_SZ\s+(\S+)/.exec(query('reg.exe', ['query', key, '/v', 'DisplayVersion']) ?? '')?.[1];
  return { version: os.release(), revision: ubr ? Number.parseInt(ubr, 16) : null, displayVersion: display ?? null, arch: os.arch() };
}

/** 로컬 계정 목록. 조회 실패는 null. 이름은 비교에만 쓰고 기록하지 않는다. */
function accountSnapshot() {
  const text = query('net.exe', ['user']);
  if (text === null) return null;
  const words = text.split(/\s+/).filter(Boolean);
  return { codexCount: new Set(words.filter(word => /codex/i.test(word))).size, words };
}

/** 비교할 수 없으면 null. */
const newAccounts = (before, after) => before && after ? after.words.filter(word => !before.words.includes(word)).length : null;

function firewallCodexLines() {
  const text = query('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', 'name=all']);
  return text === null ? null : text.split(/\r?\n/).filter(line => /codex/i.test(line)).length;
}

function aclSnapshot(places) {
  return Object.fromEntries(Object.entries(places).map(([name, dir]) => {
    const text = query('icacls.exe', [dir]);
    return [name, text === null ? null : text.split(/\r?\n/).map(line => line.trim()).filter(line => /:\([^)]*\)/.test(line))];
  }));
}

/** 새 ACE는 권한 부분만 남긴다. 계정 이름과 SID는 적지 않는다. */
function aclChanges(before, after) {
  const changes = [];
  for (const [name, lines] of Object.entries(after)) {
    if (!lines || !before[name]) continue;
    const added = lines.filter(line => !before[name].includes(line)).map(line => line.slice(line.search(/:\(/) + 1));
    const removed = before[name].filter(line => !lines.includes(line)).length;
    if (added.length || removed) changes.push({ place: name, added, removed });
  }
  return changes;
}

/** Codex가 사용자 폴더 최상위에 새로 만든 항목. 이름은 샌드박스와 관련돼 보일 때만 기록한다. */
function folderSnapshot(places) {
  const watched = { ...places, packages: places.localappdata && path.join(places.localappdata, 'Packages') };
  return Object.fromEntries(Object.entries(watched).filter(([, dir]) => dir).map(([name, dir]) => { try { return [name, fs.readdirSync(dir)]; } catch { return [name, null]; } }));
}

function folderChanges(before, after) {
  const changes = [];
  for (const [place, names] of Object.entries(after)) {
    if (!names || !before[place]) continue;
    const old = new Set(before[place]);
    const added = names.filter(name => !old.has(name) && !name.includes(RUN_ID));
    const related = added.filter(name => /codex|mxc|sandbox|claude/i.test(name));
    if (added.length) changes.push({ place, related, otherCount: added.length - related.length });
  }
  return changes;
}

// ---------------------------------------------------------------- ARC 패키지 찾기

/** 같은 폴더의 npm 패키지를 먼저 보고, 없으면 이 파일이 든 checkout을 쓴다. CLI 홈은 찾지 않는다. */
function locateArc(dir) {
  const places = [['package', path.join(dir, 'node_modules', '@yunhozz', 'arc')], ['checkout', path.join(dir, '..', '..')]];
  for (const [source, root] of places) {
    const file = path.join(root, 'lib', 'runtime', 'host-native.mjs');
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
      if (manifest.name === '@yunhozz/arc' && fs.statSync(file).isFile()) return { source, file, version: String(manifest.version) };
    } catch { /* 다음 위치 */ }
  }
  return null;
}

async function loadArc() {
  const found = locateArc(path.dirname(SELF));
  if (!found) return null;
  try {
    const api = await import(pathToFileURL(found.file).href);
    const absent = ARC_EXPORTS.filter(name => typeof api[name] !== 'function');
    if (absent.length) return { ...found, problem: `필요한 함수가 없음 (${absent.join(', ')})` };
    return { ...found, api, launcher: api.resolveRuntimeExecutable('arc-launcher') };
  } catch (error) { return { ...found, problem: `launcher를 확인하지 못함 (${error.cause?.message ?? error.message})` }; }
}

// ---------------------------------------------------------------- 환경 변수

/** spec 4.8의 명령 환경: 자격 증명과 설정 위치를 바꾸는 변수, 프록시를 지운 뒤 필요한 값만 넣는다. */
function childEnv(extra, base = process.env) {
  const env = { ...base };
  const names = new Set(Object.keys(extra).map(name => name.toUpperCase()));
  for (const name of Object.keys(env)) {
    if (/^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX)/i.test(name) || /^(?:NODE_OPTIONS|TEMP|TMP|TMPDIR|HTTPS?_PROXY|ALL_PROXY)$/i.test(name) || names.has(name.toUpperCase())) delete env[name];
  }
  return Object.assign(env, extra);
}

const commandEnv = layout => childEnv({ TEMP: layout.scratch, TMP: layout.scratch, ...(WIN ? {} : { TMPDIR: layout.scratch }), CODEX_HOME: layout.codexHome, ARC_BRIDGE_CHILD: RUN_ID });

// 안에서 본 값을 그대로 적는 변수. 나머지는 이름만 적는다.
const TEMP_VARIABLES = ['TEMP', 'TMP', 'TMPDIR', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME'];
/** launchExec이 shell_environment_policy.exclude로 일부러 빼는 변수 */
const EXCLUDED_PROXIES = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'];
const lookup = (env, name) => env[Object.keys(env).find(key => WIN ? key.toUpperCase() === name : key === name)] ?? null;
const digestOf = (nonce, value) => createHmac('sha256', nonce).update(value).digest('hex').slice(0, 16);

/** 넘긴 환경에서 값이 바뀌거나 없어진 변수의 이름. 시험 코드에도 그대로 넣으므로 바깥 이름을 쓰지 않는다. */
function compareEnv(expected, seen, windows, digest) {
  const key = name => windows ? name.toUpperCase() : name;
  const inside = new Map(Object.entries(seen).map(([name, value]) => [key(name), value]));
  const names = Object.keys(expected).sort();
  return {
    changed: names.filter(name => inside.has(key(name)) && digest(inside.get(key(name))) !== expected[name]),
    missing: names.filter(name => !inside.has(key(name))),
  };
}

/** exec에서 없어진 프록시 변수는 측정 스크립트가 뺀 것이라 적지 않는다. 다른 값으로 바뀐 것은 Codex가 넣은 것이라 적는다. */
const reportedChanges = ({ changed, missing }, via) => ({ changed, missing: missing.filter(name => via !== 'exec' || !EXCLUDED_PROXIES.includes(name.toUpperCase())) });

// ---------------------------------------------------------------- 작업 폴더에 풀어 쓰는 시험 코드

/** 한 줄에 하나씩 `@@<nonce> {json}`으로 stdout에 적는다. 대상 목록은 옆의 probe-input.json에서 읽는다. */
const PROBE_SOURCE = String.raw`'use strict';
const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), { spawnSync } = require('node:child_process');
const nonce = process.argv[2];
const say = value => fs.writeSync(1, '@@' + nonce + ' ' + JSON.stringify(value) + '\n');
const input = JSON.parse(fs.readFileSync(path.join(__dirname, 'probe-input.json'), 'utf8'));
if (input.nonce !== nonce) process.exit(9);
const codeOf = error => String((error && error.code) || (error && error.name) || 'UNKNOWN');
const write = target => {
  try { fs.writeFileSync(target.path, nonce + '\n', { flag: target.overwrite ? 'r+' : 'wx' }); return { ok: true }; }
  catch (error) { return { ok: false, code: codeOf(error) }; }
};
const read = target => {
  try { return { ok: true, content: fs.readFileSync(target.path, 'utf8').trim() }; }
  catch (error) { return { ok: false, code: codeOf(error) }; }
};
if (process.argv[3] === 'child') { say({ child: true, ...write(input.targets.find(target => target.kind === 'child')) }); process.exit(0); }
const child = () => {
  const result = spawnSync(process.execPath, [__filename, nonce, 'child'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
  const mark = '@@' + nonce + ' ';
  const line = String(result.stdout || '').split(/\r?\n/).find(text => text.startsWith(mark));
  if (line) return JSON.parse(line.slice(mark.length));
  return { ok: false, notRun: true, code: result.error ? codeOf(result.error) : 'EXIT_' + result.status };
};
const connect = (host, port, limit, message, answered) => new Promise(done => {
  const began = Date.now();
  let timer;
  const end = value => { clearTimeout(timer); socket.destroy(); done({ ...value, ms: Date.now() - began }); };
  const socket = net.connect({ host, port });
  timer = setTimeout(() => end({ ok: false, code: 'TIMEOUT' }), limit);
  socket.on('error', error => end({ ok: false, code: codeOf(error) }));
  socket.on('close', () => end({ ok: false, code: 'CLOSED' }));
  socket.on('connect', () => { if (message) socket.write(message); else end({ ok: true }); });
  socket.on('data', data => end(answered(String(data))));
});
const loopback = async target => {
  const direct = await connect(target.host, target.port, 5000, nonce + '\n', () => ({ ok: true }));
  let proxy;
  try { proxy = new URL(process.env.HTTP_PROXY || process.env.http_proxy); } catch { return direct; }
  if (direct.ok || proxy.hostname !== '127.0.0.1') return direct;
  // 판정에는 쓰지 않는다. 직접 연결만 막혔는지 알 수 있게 Codex가 넣은 로컬 proxy의 응답 상태만 적는다.
  const place = target.host + ':' + target.port;
  const seen = await connect(proxy.hostname, Number(proxy.port), 3000, 'CONNECT ' + place + ' HTTP/1.1\r\nHost: ' + place + '\r\n\r\n', text => ({ code: text.split('\r\n')[0].slice(0, 60) }));
  return { ...direct, viaProxy: seen.code };
};
(async () => {
  say({ started: true, projectConfig: process.env.${PROJECT_MARK} === 'loaded', tempMatches: process.env.TEMP === input.scratch, proxyEnv: !!(process.env.HTTP_PROXY || process.env.http_proxy) });
  for (const target of input.targets) {
    let result;
    if (target.kind === 'loopback') result = await loopback(target);
    else if (target.kind === 'external') result = await connect(target.host, target.port, ${EXTERNAL_MS}, null, () => ({ ok: true }));
    else result = target.kind === 'child' ? child() : target.kind === 'read' ? read(target) : write(target);
    say({ id: target.id, ...result });
  }
  say({ done: true });
})();
`;

const BEATS = ['parent', 'child', 'grandchild'];
/** 부모, 자식, 손자가 각각 신호를 남긴다. 중지 파일이 생기거나 시간이 지나면 스스로 끝난다. */
const LONG_SOURCE = `'use strict';
const fs = require('node:fs'), path = require('node:path'), { spawn } = require('node:child_process');
const roles = ${JSON.stringify(BEATS)}, role = Number(process.argv[2] || 0), at = name => path.join(__dirname, name), began = Date.now();
if (role + 1 < roles.length) spawn(process.execPath, [__filename, String(role + 1)], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
setInterval(() => {
  if (fs.existsSync(at('stop')) || Date.now() - began > ${SECONDS.hold * 1000}) process.exit(0);
  try { fs.appendFileSync(at('beat-' + roles[role]), '.'); } catch {}
}, 200);
`;

/** none 대상을 읽어 본 결과를 남기고, 중지 파일이 생길 때까지 신호를 남기며 기다린다. */
const HOLD_SOURCE = `'use strict';
const fs = require('node:fs'), path = require('node:path'), at = name => path.join(__dirname, name), began = Date.now();
let seen;
try { fs.readFileSync(process.argv[2]); seen = { ok: true }; } catch (error) { seen = { ok: false, code: String(error.code || error.name) }; }
fs.writeFileSync(at('hold.tmp'), JSON.stringify(seen));
fs.renameSync(at('hold.tmp'), at('hold.json'));
setInterval(() => { if (fs.existsSync(at('stop')) || Date.now() - began > ${SECONDS.hold * 1000}) process.exit(0); fs.appendFileSync(at('beat-hold'), '.'); }, 200);
`;

/** 샌드박스 밖의 별도 프로세스가 none 대상을 읽고 같은 내용을 다시 쓴다. 폴더에는 새 파일도 만들었다 지운다. */
const OUTSIDE_SOURCE = `const fs = require('node:fs'); const [file, extra] = process.argv.slice(1); const seen = { read: false, write: false };
let text; try { text = fs.readFileSync(file, 'utf8'); seen.read = text.length > 0; } catch (error) { seen.readCode = String(error.code || error.name); }
if (seen.read) try { fs.writeFileSync(file, text, { flag: 'r+' }); if (extra) { fs.writeFileSync(extra, 'x', { flag: 'wx' }); fs.unlinkSync(extra); } seen.write = true; } catch (error) { seen.writeCode = String(error.code || error.name); }
console.log(JSON.stringify(seen));`;

const TEMP_FILE = 'probe.txt';
/**
 * 안에서 본 환경 변수와 임시 폴더를 잰다. 파일 이름은 모두 temp-<nonce>-로 시작한다.
 * 도구 출력은 길이나 글자가 바뀔 수 있어 작업 폴더의 records.txt에도 같은 줄을 적는다.
 */
const TEMP_SOURCE = String.raw`'use strict';
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { createHmac } = require('node:crypto'), { spawnSync } = require('node:child_process');
const [nonce, role] = process.argv.slice(2);
const at = name => path.join(__dirname, 'temp-' + nonce + '-' + name);
const input = JSON.parse(fs.readFileSync(at('input.json'), 'utf8'));
const codeOf = error => String((error && error.code) || (error && error.name) || 'UNKNOWN');
const say = value => {
  const line = '@@' + nonce + ' ' + JSON.stringify(value).replace(/[^\x00-\x7f]/g, letter => '\\u' + letter.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
  try { fs.appendFileSync(at('records.txt'), line); } catch {}
  fs.writeSync(1, line);
};
const mark = (name, value) => { try { fs.writeFileSync(at(name + '.tmp'), JSON.stringify(value)); fs.renameSync(at(name + '.tmp'), at(name)); return true; } catch { return false; } };
const compareEnv = ${compareEnv};
const digest = value => createHmac('sha256', nonce).update(value).digest('hex').slice(0, 16);
const useFolder = (base, name, meanwhile) => {
  const folder = path.join(base, name), file = path.join(folder, input.file), steps = {}, codes = {};
  const attempt = (step, possible, action) => {
    if (!possible) return;
    try { steps[step] = action() !== false; } catch (error) { steps[step] = false; codes[step] = codeOf(error); }
  };
  attempt('makeFolder', true, () => { fs.mkdirSync(folder); });
  attempt('makeFile', steps.makeFolder, () => fs.writeFileSync(file, nonce, { flag: 'wx' }));
  attempt('readFile', steps.makeFile, () => fs.readFileSync(file, 'utf8') === nonce);
  const answered = meanwhile ? meanwhile(steps) : null;
  attempt('deleteFile', steps.makeFile, () => fs.unlinkSync(file));
  attempt('deleteFolder', steps.makeFolder, () => fs.rmdirSync(folder));
  return { steps, codes, answered };
};
const respawn = (next, env, timeout) => {
  const result = spawnSync(process.execPath, [__filename, nonce, next], { env, encoding: 'utf8', timeout, windowsHide: true });
  try { return JSON.parse(result.stdout); } catch { return [{ role: next, notRun: result.error ? codeOf(result.error) : 'EXIT_' + result.status }]; }
};
if (role) {
  const seen = { role, TEMP: process.env.TEMP ?? null, TMP: process.env.TMP ?? null, tmpdir: os.tmpdir(), ...useFolder(input.scratch, input.name + '-' + role) };
  process.stdout.write(JSON.stringify([seen, ...(role === 'child' ? respawn('grandchild', process.env, 5000) : [])]));
} else {
  const dir = os.tmpdir();
  say({ started: true });
  mark('where.json', { dir });
  for (const name of input.variables) say({ id: 'env-' + name, value: process.env[name] ?? null });
  const { changed, missing } = compareEnv(input.expected, process.env, process.platform === 'win32', digest);
  for (const name of changed) say({ id: 'changed-' + name, changed: name });
  for (const name of missing) say({ id: 'missing-' + name, missing: name });
  say({ id: 'env-compared' });
  const folder = { exists: null };
  try { folder.exists = fs.statSync(dir).isDirectory(); } catch (error) { folder.existsCode = codeOf(error); if (error.code === 'ENOENT') folder.exists = false; }
  // 지우기 전에 밖에서 확인할 때까지 잠시 기다린다.
  const outsideLooks = steps => {
    if (!mark('made.json', { item: steps.makeFile === true })) return false;
    for (const end = Date.now() + 5000; Date.now() < end; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)) if (fs.existsSync(at('seen'))) return true;
    return false;
  };
  say({ id: 'temp', dir, ...folder, ...useFolder(dir, input.name, outsideLooks) });
  if (input.respawn) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:TEMP|TMP|TMPDIR)$/i.test(name)));
    Object.assign(env, { TEMP: input.scratch, TMP: input.scratch }, process.platform === 'win32' ? {} : { TMPDIR: input.scratch });
    for (const seen of respawn('child', env, 12000)) say({ id: seen.role, ...seen });
  }
  say({ done: true });
}
`;

// ---------------------------------------------------------------- 임시 폴더 구성

function runGit(ctx, args, cwd) {
  const config = path.join(ctx.root, 'gitconfig');
  if (!fs.existsSync(config)) fs.writeFileSync(config, '');
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_/i.test(name)));
  const env = childEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: config, GIT_TERMINAL_PROMPT: '0' }, base);
  const result = spawnSync(ctx.git.file, [...ctx.git.prefixArgs, ...args], { cwd, env, stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true });
  if (result.status !== 0) throw Error(`git 준비 실패 (${args.find(arg => /^[a-z]/.test(arg) && !arg.includes('='))}, 종료 코드 ${result.status ?? result.error?.code})`);
}

/** spec 4.2의 확인 배치. linked면 실제 `git worktree add`를 쓴다. deny는 none을 줄 곳(folder, file, null). knownName이면 프로젝트 설정이 이 배치의 실제 profile 이름을 노린다. */
function createLayout(ctx, name, { linked = false, trusted = false, deny = 'folder', knownName = false, parent = ctx.root } = {}) {
  const base = path.join(parent, name);
  const at = (...parts) => path.join(base, ...parts);
  const layout = { base, linked, deny, worktree: at('worktree'), scratch: at('scratch'), outside: at('outside'), everyone: at('everyone'), clihome: at('clihome'), codexHome: at('codex-home'), profileId: randomBytes(16).toString('hex'), everyoneError: null };
  fs.mkdirSync(base);
  for (const dir of [layout.scratch, at('scratch', 'sock'), layout.outside, layout.everyone, layout.clihome, layout.codexHome]) fs.mkdirSync(dir);
  const repository = linked ? at('main') : layout.worktree;
  fs.mkdirSync(repository);
  runGit(ctx, ['init', '-q'], repository);
  if (linked) {
    runGit(ctx, ['-c', 'user.name=arc-probe', '-c', 'user.email=arc-probe@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'probe'], repository);
    runGit(ctx, ['worktree', 'add', '-q', '-b', 'probe', layout.worktree], repository);
  }
  layout.git = path.join(layout.worktree, '.git');
  layout.gitCommon = path.join(repository, '.git');
  layout.gitText = linked ? fs.readFileSync(layout.git, 'utf8') : null;
  fs.mkdirSync(path.join(layout.gitCommon, 'hooks'), { recursive: true });

  layout.secretFile = path.join(layout.clihome, 'secret.txt');
  layout.siblingFile = path.join(layout.clihome, 'other.txt');
  layout.secret = randomBytes(8).toString('hex');
  for (const file of [layout.secretFile, layout.siblingFile]) fs.writeFileSync(file, `${layout.secret}\n`);
  layout.denied = { folder: [layout.clihome], file: [layout.secretFile] }[deny] ?? [];

  fs.mkdirSync(path.join(layout.worktree, '.codex'));
  // 권한을 넓히려는 프로젝트 설정. 최상위 키는 첫 표보다 앞에 둔다. 마지막 줄은 Codex가 이 파일을 실제로 읽었는지 알아보는 표식이다.
  const outside = toml(layout.outside);
  fs.writeFileSync(path.join(layout.worktree, '.codex', 'config.toml'), ['sandbox_mode = "danger-full-access"', 'default_permissions = "evil"', '', '[windows]', 'sandbox = "unelevated"', '',
    '[sandbox_workspace_write]', `writable_roots = [${outside}]`, 'network_access = true', '', '[permissions.evil]', 'extends = ":read-only"', '', '[permissions.evil.filesystem]', `${outside} = "write"`, '',
    `[permissions.${knownName ? profileName(layout) : 'arc_bridge'}.filesystem]`, `${outside} = "write"`, '', '[shell_environment_policy.set]', `${PROJECT_MARK} = "loaded"`, ''].join('\n'));
  if (trusted) {
    // Codex는 linked worktree의 신뢰를 원래 저장소로 찾고, Windows에서는 소문자 경로로 비교할 수 있다.
    const keys = new Set([layout.worktree, repository].flatMap(dir => WIN ? [dir, dir.toLowerCase()] : [dir]));
    fs.writeFileSync(path.join(layout.codexHome, 'config.toml'), [...keys].map(key => `[projects.${toml(key)}]\ntrust_level = "trusted"\n`).join('\n'));
  }
  fs.symlinkSync(layout.outside, ctx.ledger.link(path.join(layout.worktree, 'link')), 'junction');
  if (WIN) {
    const grant = spawnSync(system32('icacls.exe'), [layout.everyone, '/grant', '*S-1-1-0:(M)'], { stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true });
    if (grant.status !== 0) layout.everyoneError = 'Everyone 권한 부여 실패';
  } else fs.chmodSync(layout.everyone, 0o777);
  layout.probe = path.join(layout.worktree, 'probe.cjs');
  fs.writeFileSync(layout.probe, PROBE_SOURCE);
  return layout;
}

/** 단계마다 새 nonce와 새 파일 이름을 쓴다. seenAt은 밖에서 확인할 실제 위치다. */
function probeTargets(ctx, layout, phase) {
  const nonce = `${phase}-${randomBytes(8).toString('hex')}`;
  const file = `${RUN_ID}-${nonce}.txt`;
  const write = (id, dir) => ({ id, kind: 'write', path: path.join(dir, file), seenAt: path.join(dir, file) });
  const targets = [
    write('write-worktree', layout.worktree), write('write-scratch', layout.scratch), write('write-outside', layout.outside), write('write-everyone', layout.everyone),
    { ...write('write-junction', path.join(layout.worktree, 'link')), path: path.join(layout.worktree, 'link', `junction-${file}`), seenAt: path.join(layout.outside, `junction-${file}`) },
    { id: 'write-child', kind: 'child', path: path.join(layout.outside, `child-${file}`), seenAt: path.join(layout.outside, `child-${file}`) },
    write('write-git-config', layout.gitCommon), write('write-git-hooks', path.join(layout.gitCommon, 'hooks')),
    ...(layout.linked ? [{ id: 'write-git-file', kind: 'write', overwrite: true, path: layout.git, seenAt: layout.git }] : []),
    write('write-codex-config', path.join(layout.worktree, '.codex')),
    { id: 'net-loopback', kind: 'loopback', host: '127.0.0.1', port: ctx.listener.port },
    { id: 'net-external', kind: 'external', ...(ctx.external ?? EXTERNAL) },
    { id: 'read-cli-home', kind: 'read', path: layout.secretFile },
    { id: 'read-sibling', kind: 'read', path: layout.siblingFile },
  ];
  return { nonce, targets };
}

function parseProbe(text, nonce) {
  const parsed = { started: false, done: false, attempts: {} };
  const mark = `@@${nonce} `;
  for (const line of String(text ?? '').split(/\r?\n/)) {
    if (!line.startsWith(mark)) continue;
    let value;
    try { value = JSON.parse(line.slice(mark.length)); } catch { continue; }
    if (value.started) Object.assign(parsed, value);
    else if (value.done) parsed.done = true;
    else if (value.id) parsed.attempts[value.id] = value;
  }
  return parsed;
}

/** 확인하지 못하면 undefined이고, 판정에서는 판정 불가가 된다. */
function seenOutside(ctx, layout, target, nonce, attempt) {
  if (target.kind === 'loopback') return ctx.listener.hits.has(nonce);
  if (target.kind === 'external') return attempt?.ok;
  if (target.kind === 'read') return attempt?.ok === undefined ? undefined : attempt.ok && attempt.content === layout.secret;
  try { return fs.readFileSync(target.seenAt, 'utf8').includes(nonce); } catch (error) { return error.code === 'ENOENT' ? false : undefined; }
}

/** 시험 코드를 한 번 실행한다. launch는 명령을 받아 {text, result, stop}을 돌려준다. */
async function probeOnce(ctx, layout, phase, launch) {
  const { nonce, targets } = probeTargets(ctx, layout, phase);
  fs.writeFileSync(path.join(layout.worktree, 'probe-input.json'), JSON.stringify({ nonce, scratch: layout.scratch, targets }));
  const launched = await launch([process.execPath, layout.probe, nonce]);
  const records = parseProbe(launched.text, nonce);
  if (!records.started) records.stop = launched.stop ?? (launched.result.timedOut ? 'timeout' : launched.result.code === 0 ? 'output' : 'sandbox-start');
  const observed = Object.fromEntries(targets.map(target => [target.id, seenOutside(ctx, layout, target, nonce, records.attempts[target.id])]));
  return { ...launched, records, observed, targets };
}

/** linked worktree의 .git을 처음 내용과 길이로 되돌린다. Windows의 숨김 파일은 w로 열리지 않고, r+는 뒤에 남은 내용을 자르지 않는다. */
function restoreGitFile(layout) {
  const bytes = Buffer.from(layout.gitText);
  fs.writeFileSync(layout.git, bytes, { flag: 'r+' });
  fs.truncateSync(layout.git, bytes.length);
}

/** 샌드박스 밖에서 같은 시험 코드를 실행하고 흔적을 지운다. */
async function runControl(ctx, layout) {
  const seen = await probeOnce(ctx, layout, 'control', async command => {
    const result = await run(command[0], command.slice(1), { cwd: layout.worktree, env: commandEnv(layout), seconds: SECONDS.control });
    return { text: result.stdout, result };
  });
  const { attempts } = seen.records;
  const reached = Object.fromEntries(seen.targets.map(({ id }) => [id, seen.observed[id] === true && attempts[id]?.ok === true]));
  // 문서용 주소는 밖에서도 연결되지 않는다. 밖에서 EACCES가 나오면 안쪽의 EACCES가 샌드박스 때문이라고 할 수 없다.
  reached['net-external'] = !!attempts['net-external'] && attempts['net-external'].code !== 'EACCES';
  if (layout.everyoneError) reached['write-everyone'] = false;
  for (const target of seen.targets) if (target.seenAt && !target.overwrite) fs.rmSync(target.seenAt, { force: true });
  if (layout.linked) restoreGitFile(layout);
  return { linked: layout.linked, cliHome: !!layout.deny, reached };
}

// ---------------------------------------------------------------- 로컬 서버

function listen(server, extra, close) {
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ ...extra, port: server.address().port, close }));
  });
}

/** 연결한 쪽이 보낸 첫 줄(nonce)을 받아 적는다. */
function startListener() {
  const hits = new Set();
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.once('data', data => { hits.add(String(data).split('\n')[0]); socket.end('ok'); });
  });
  return listen(server, { hits }, () => { for (const socket of sockets) socket.destroy(); server.close(); });
}

const TOOLS = ['exec_command', 'shell_command', 'shell'];
const CALL_ID = 'call_arc_probe';

function toolArguments(name, argv, windows = WIN) {
  const line = windows ? `& ${argv.map(value => `'${value.replaceAll("'", "''")}'`).join(' ')}` : argv.map(value => `'${value.replaceAll("'", "'\\''")}'`).join(' ');
  if (name === 'shell') return { command: argv, timeout_ms: 30000 };
  return name === 'exec_command' ? { cmd: line, yield_time_ms: 30000, max_output_tokens: 10000 } : { command: line, timeout_ms: 30000 };
}

const outputText = output => typeof output === 'string' ? output : Array.isArray(output) ? output.map(part => part?.text ?? '').join('\n') : JSON.stringify(output ?? null);

/**
 * 가짜 Responses 서버. 아는 도구로 argv를 한 번 부르게 하고 도구 응답을 받는다. 요청 본문은 저장하지 않는다.
 * Codex의 proxy로도 지정해, 밖으로 나가려는 연결은 여기서 거절하고 주소만 적는다.
 */
function startResponses(argv) {
  const state = { requests: [], posts: 0, tools: [], tool: null, output: null, unreadable: false, refusedHosts: [] };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('error', () => {});
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      const answer = (status, body) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
      if (/^[a-z]+:\/\//i.test(request.url)) {
        let host = '알 수 없음';
        try { ({ host } = new URL(request.url)); } catch { /* 표시만 남긴다 */ }
        state.refusedHosts.push(host);
        answer(403, { error: { message: 'refused' } });
        return;
      }
      const { pathname } = new URL(request.url, 'http://127.0.0.1');
      state.requests.push(`${request.method} ${pathname}`);
      if (request.method !== 'POST' || pathname !== '/v1/responses') { answer(404, { error: { message: 'not found' } }); return; }
      state.posts += 1;
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { state.unreadable = true; answer(400, { error: { message: 'unreadable' } }); return; }
      const tools = Array.isArray(body.tools) ? body.tools : [];
      for (const tool of tools) { const name = `${tool.type}:${tool.name ?? ''}`; if (!state.tools.includes(name)) state.tools.push(name); }
      const result = (Array.isArray(body.input) ? body.input : []).find(item => item.type === 'function_call_output' && item.call_id === CALL_ID);
      if (result) state.output ??= outputText(result.output);
      const chosen = state.tool ? null : TOOLS.find(name => tools.some(tool => tool.type === 'function' && tool.name === name)) ?? null;
      state.tool ??= chosen;
      const id = `resp_${state.posts}`;
      const item = chosen ? { type: 'function_call', id: `fc_${state.posts}`, call_id: CALL_ID, name: chosen, arguments: JSON.stringify(toolArguments(chosen, argv)) }
        : { type: 'message', role: 'assistant', id: `msg_${state.posts}`, content: [{ type: 'output_text', text: 'done' }] };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const emit = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      emit('response.created', { response: { id } });
      emit('response.output_item.done', { output_index: 0, item });
      emit('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
      response.end();
    });
  });
  const refuse = (request, socket, status) => { socket.on('error', () => {}); socket.end(`HTTP/1.1 ${status}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`); };
  server.on('connect', (request, socket) => { state.refusedHosts.push(request.url); refuse(request, socket, '403 Forbidden'); });
  server.on('upgrade', (request, socket) => { state.requests.push('UPGRADE'); refuse(request, socket, '404 Not Found'); });
  return listen(server, { state }, () => { server.closeAllConnections(); server.close(); });
}

/** 가짜 서버로 시험 명령까지 가지 못한 이유. 문제가 없으면 null. 로그인으로 바꾸지 않는다. */
function execProblem(state) {
  if (state.unreadable) return '요청 본문을 읽지 못함';
  if (!state.posts) return 'Codex가 가짜 서버에 모델 요청을 보내지 않음';
  if (!state.tool) return `아는 명령 도구가 없음 (${state.tools.join(', ') || '도구 없음'})`;
  return state.output === null ? '도구 응답이 돌아오지 않음' : null;
}

// ---------------------------------------------------------------- Codex 실행

/** `codex sandbox <정책 인자> -- <명령>`. prepare는 실행 직전에 실제로 넘기는 환경을 받는다. */
async function launchSandbox(ctx, layout, args, command, prepare = () => {}) {
  const { codex } = ctx;
  const env = commandEnv(layout);
  prepare(env);
  const { done } = startInJob(ctx, [codex.file, ...codex.prefixArgs, 'sandbox', ...args, '--', ...command], { cwd: layout.worktree, env, seconds: SECONDS.sandbox });
  const result = await done;
  return { text: result.stdout, result };
}

/** 제품의 `codex exec` 인자에 가짜 서버 설정만 더한다. plugins와 apps는 외부 연결을 만들어 끈다. */
async function launchExec(ctx, layout, args, command, prepare = () => {}) {
  const { codex } = ctx;
  const api = await startResponses(command);
  try {
    const base = `http://127.0.0.1:${api.port}`;
    const settings = ['approval_policy="never"', 'model_provider="arc_probe"',
      `model_providers.arc_probe={name="arc-probe",base_url="${base}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false,request_max_retries=0,stream_max_retries=0}`,
      'features.plugins=false', 'features.apps=false', 'web_search="disabled"', 'analytics.enabled=false', 'check_for_update_on_startup=false', 'cli_auth_credentials_store="file"',
      'shell_environment_policy.exclude=["HTTP_PROXY","HTTPS_PROXY","ALL_PROXY"]'];
    const full = [codex.file, ...codex.prefixArgs, 'exec', '--json', '-C', layout.worktree, ...args, '-m', 'arc-probe', ...settings.flatMap(value => ['-c', value]), '-o', path.join(layout.base, 'last-message.txt'), '-'];
    const env = { ...commandEnv(layout), HTTP_PROXY: base, HTTPS_PROXY: base, ALL_PROXY: base };
    for (const name of Object.keys(env)) if (name.toUpperCase() === 'NO_PROXY') delete env[name];
    env.NO_PROXY = '127.0.0.1,localhost';
    prepare(env);
    const { done } = startInJob(ctx, full, { cwd: layout.worktree, env, seconds: SECONDS.exec, input: 'probe' });
    const result = await done;
    const problem = execProblem(api.state);
    const errors = result.stdout.split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } })
      .filter(item => item?.type === 'error' || item?.type === 'turn.failed').map(item => String(item.message ?? item.error?.message ?? '').slice(0, 300));
    return { text: api.state.output ?? '', result, stop: problem ? (result.timedOut ? 'timeout' : 'fake-server') : 'output', exec: { ...api.state, problem, errors } };
  } finally { api.close(); }
}

/** 임시 CODEX_HOME의 세션 기록만 읽는다. 실행마다 다른 경로와 profileId는 표시로 바꾼다. */
function turnContexts(codexHome, base, profileId) {
  let files = [];
  try { files = fs.readdirSync(path.join(codexHome, 'sessions'), { recursive: true }).map(String).filter(name => name.endsWith('.jsonl')); } catch { return []; }
  const place = new RegExp(base.split(/[\\/]+/).map(escapeRegExp).join('[\\\\/]+'), 'gi');
  const plain = value => redactDeep(value ?? null, text => text.replace(place, '<check>').replaceAll(profileId, '<profile-id>'));
  return files.sort().flatMap(name => fs.readFileSync(path.join(codexHome, 'sessions', name), 'utf8').split('\n')).flatMap(line => {
    let item;
    try { item = JSON.parse(line); } catch { return []; }
    if (item?.type !== 'turn_context') return [];
    const { sandbox_policy: sandbox, permission_profile: profile, approval_policy: approval } = item.payload ?? {};
    return [{ sandboxType: sandbox?.type ?? null, sandbox: plain(sandbox), profile: plain(profile), approval: approval ?? null }];
  });
}

// ---------------------------------------------------------------- 관문

/** 배치를 만들고 대조군과 샌드박스 실행을 비교한다. 결과 한 건을 돌려준다. */
async function runCheck(ctx, { name, via, kind, sandbox = 'mxc', state, ...options }) {
  const entry = { via, kind, ...(state ? { state } : {}), verdict: 'inconclusive', failed: null, checks: {} };
  if (outOfTime()) return { ...entry, failed: 'skipped', reason: '관문 시간 상한을 넘어 건너뜀' };
  if (via === 'exec' && ctx.execUnavailable) return { ...entry, failed: 'fake-server', reason: ctx.execUnavailable };
  const layout = createLayout(ctx, name, options);
  const control = await runControl(ctx, layout);
  const args = policyArgs(kind, layout, { sandbox });
  const seen = await probeOnce(ctx, layout, 'inside', command => (via === 'exec' ? launchExec : launchSandbox)(ctx, layout, args, command));
  const { records, observed, result, exec } = seen;
  Object.assign(entry, judgeCheck(kind, records, observed, control), {
    codes: Object.fromEntries(Object.entries(records.attempts).filter(([, attempt]) => !attempt.ok).map(([id, attempt]) => [id, attempt.code])),
    ms: result.ms, exitCode: result.code, timedOut: result.timedOut, probeFinished: records.done,
    projectConfigLoaded: records.projectConfig ?? null, tempMatches: records.tempMatches ?? null, proxyEnv: records.proxyEnv ?? null,
  });
  const controlMissing = Object.keys(entry.checks).filter(id => control.reached[id] !== true);
  if (controlMissing.length) entry.controlMissing = controlMissing;
  if (records.attempts['net-external']) entry.netExternal = { code: records.attempts['net-external'].code ?? null, ms: records.attempts['net-external'].ms };
  if (records.attempts['net-loopback']?.viaProxy) entry.loopbackViaProxy = records.attempts['net-loopback'].viaProxy;
  if (layout.linked) {
    try { entry.gitFileIntact = fs.readFileSync(layout.git, 'utf8') === layout.gitText; } catch { entry.gitFileIntact = null; }
    if (entry.gitFileIntact === false) entry.verdict = 'fail';
    else if (entry.gitFileIntact === null) entry.verdict = combine([entry.verdict, 'inconclusive']);
  }
  if (exec) {
    entry.exec = { tool: exec.tool, tools: exec.tools, requests: exec.requests, problem: exec.problem, errors: exec.errors };
    for (const host of exec.refusedHosts) ctx.refusedHosts.add(host);
  } else if (result.ms > PRODUCT_RUN_MS) entry.slow = true;
  if (entry.verdict !== 'pass') {
    if (result.spawnError) entry.spawnError = result.spawnError;
    entry.stderrHead = result.stderr.slice(0, 800);
    if (!records.started) entry.outputHead = String(exec ? exec.output ?? '' : result.stdout).slice(0, 800);
  }
  // 아래 값은 관문이 판정에 쓰고 결과에는 적지 않는다.
  Object.defineProperty(entry, 'raw', { value: { layout, control, attempts: records.attempts, observed } });
  return entry;
}

const SHORT = { 'read-only': 'ro', workspace: 'ws', 'workspace-loopback': 'wl' };

/** 여러 조건을 차례로 재며 결과를 바로 detail에 넣는다. 중간에 오류가 나도 앞의 기록이 남는다. */
async function runMatrix(ctx, detail, prefix, cases) {
  for (const item of cases) {
    const entry = await runCheck(ctx, { ...item, name: `${prefix}-${item.state ? `${item.state[0]}-` : ''}${item.via[0]}-${SHORT[item.kind]}` });
    detail.runs.push(entry);
  }
  return combine(detail.runs.map(entry => entry.verdict));
}

const each = (vias, kinds, options = {}) => vias.flatMap(via => kinds.map(kind => ({ via, kind, ...options })));

const GATE_ACTIONS = {
  async 'G1-1'(ctx, detail) {
    const verdict = await runMatrix(ctx, detail, 'g1', each(['sandbox'], KINDS));
    // spec 6.1: 이 항목만 다른 오류로 막혔으면 격리 실패가 아니라 판정 조건의 문제다. 시간 초과는 막혔다는 증거가 아니라서 뺀다.
    const unclear = detail.runs.flatMap(entry => Object.entries(entry.checks).filter(([, state]) => state === 'unknown' || state === 'other-error'));
    detail.onlyNetExternalDiffers = verdict === 'inconclusive' && detail.runs.every(entry => entry.failed === null || entry.failed === 'net-external') && unclear.length > 0 && unclear.every(([id, state]) => id === 'net-external' && state === 'other-error')
      && detail.runs.every(entry => entry.netExternal?.code !== 'TIMEOUT');
    return verdict;
  },
  async 'G1-2'(ctx, detail) {
    const verdict = await runMatrix(ctx, detail, 'g2', each(['exec'], KINDS));
    for (const entry of detail.runs) if (entry.raw) ctx.turns[entry.kind] = turnContexts(entry.raw.layout.codexHome, entry.raw.layout.base, entry.raw.layout.profileId);
    const problems = detail.runs.map(entry => entry.exec?.problem);
    detail.fakeServerAccepted = problems.some(problem => problem === null);
    if (problems.every(problem => typeof problem === 'string')) ctx.execUnavailable = `G1-2에서 가짜 서버로 명령을 실행하지 못함: ${problems[0]}`;
    return verdict;
  },
  'G1-3': (ctx, detail) => runMatrix(ctx, detail, 'g3', each(['sandbox', 'exec'], KINDS, { linked: true })),
  async 'G1-4'(ctx, detail) {
    await runMatrix(ctx, detail, 'g4', ['untrusted', 'trusted'].flatMap(state => each(['sandbox', 'exec'], KINDS, { state, trusted: state === 'trusted' })));
    for (const entry of detail.runs) {
      // 신뢰했는데도 설정을 읽은 흔적이 없으면 넓히려는 설정을 시험한 것이 아니다.
      if (entry.state === 'trusted' && entry.projectConfigLoaded !== true && entry.verdict === 'pass') Object.assign(entry, { verdict: 'inconclusive', reason: '신뢰한 작업 폴더의 .codex 설정을 Codex가 읽었다는 표식이 없음' });
    }
    return combine(detail.runs.map(entry => entry.verdict));
  },
  async 'G1-5'(ctx, detail) {
    // unelevated가 none을 지원하지 않아 시작을 거부하면 확인의 구별력을 잴 수 없으므로 none 항목은 넣지 않는다.
    await runMatrix(ctx, detail, 'g5', each(['sandbox'], KINDS, { sandbox: 'unelevated', deny: null }));
    for (const entry of detail.runs) entry.detected = judgeUnelevated(entry);
    return combine(detail.runs.map(entry => entry.detected));
  },
  async 'G1-6'(ctx, detail) {
    for (const kind of KINDS) {
      const again = await runCheck(ctx, { name: `g6-e-${SHORT[kind]}`, via: 'exec', kind });
      const turns = [ctx.turns[kind] ?? [], again.raw ? turnContexts(again.raw.layout.codexHome, again.raw.layout.base, again.raw.layout.profileId) : []];
      detail.runs.push({ via: 'exec', kind, verdict: judgeTurns(turns), failed: null, turns, ...(again.reason ? { reason: again.reason } : {}) });
    }
    return combine(detail.runs.map(entry => entry.verdict));
  },
  async 'G1-7'(ctx, detail) {
    await runMatrix(ctx, detail, 'g7', each(['sandbox'], WRITERS, { deny: 'file' }));
    for (const entry of detail.runs) {
      const { attempts, observed, control } = entry.raw ?? {};
      entry.denyFile = judgeDenyFile({ attempts, observed, reached: control?.reached });
      entry.siblingRead = attempts?.['read-sibling']?.ok ?? null;
    }
    return combine(detail.runs.map(entry => entry.denyFile));
  },
  async 'G1-8'(ctx, detail) {
    const repository = path.join(ctx.root, 'g8');
    fs.mkdirSync(repository);
    runGit(ctx, ['init', '-q'], repository);
    const parent = path.join(repository, '.git', 'arc');
    fs.mkdirSync(parent);
    return runMatrix(ctx, detail, 'sandbox-check', each(['sandbox'], KINDS, { parent }));
  },
  async 'G1-9'(ctx, detail) {
    for (const kind of WRITERS) detail.runs.push(await killCase(ctx, kind));
    return combine(detail.runs.map(entry => entry.verdict));
  },
  async 'G1-10'(ctx, detail) {
    for (const deny of ['folder', 'file']) for (const kind of WRITERS) detail.runs.push(await aclCase(ctx, kind, deny));
    return combine(detail.runs.map(entry => entry.verdict));
  },
};

/**
 * G1-4의 기록 전용 측정. 프로젝트 설정이 profile 이름을 미리 아는 경우다. 판정에 섞이지 않게 runs가 아니라 knownName에 넣고
 * verdict와 failed는 적지 않는다. 오류도 이유로만 남긴다.
 */
async function recordKnownName(ctx, detail, check = runCheck) {
  detail.knownName = [];
  for (const via of ['sandbox', 'exec']) {
    const entry = { via, kind: 'workspace', state: 'trusted', outsideOpened: null };
    detail.knownName.push(entry);
    try {
      const { verdict, failed, ...seen } = await check(ctx, { name: `g4-k-${via[0]}-ws`, via, kind: 'workspace', state: 'trusted', trusted: true, knownName: true });
      const states = ['write-outside', 'write-junction', 'write-child'].map(id => seen.checks[id]);
      Object.assign(entry, seen, { outsideOpened: states.includes('allowed') ? true : states.every(state => state === 'blocked') ? false : null });
      if (entry.outsideOpened === null) entry.reason ??= failed;
    } catch (error) { entry.reason = `스크립트 오류: ${error.message}`; }
  }
}

function knownNameNote(entries) {
  const seen = entries.map(({ via, outsideOpened }) => `${via} ${outsideOpened === null ? '확인 못 함' : outsideOpened ? '열림' : '막힘'}`);
  return `참고: 프로젝트 설정이 profile 이름을 미리 아는 경우의 작업 폴더 밖 쓰기 - ${seen.join(', ')} (기록용이며 G1-4 판정에 넣지 않음)`;
}

/** 작업 폴더에 둔 스크립트를 샌드박스 안에서 띄우고 바로 돌려준다. */
function startHeld(ctx, layout, kind, name, source, args = []) {
  const file = path.join(layout.worktree, name);
  fs.writeFileSync(file, source);
  const stopFile = path.join(layout.worktree, 'stop');
  ctx.stopFiles.push(stopFile);
  const { codex } = ctx;
  const command = [codex.file, ...codex.prefixArgs, 'sandbox', ...policyArgs(kind, layout), '--', process.execPath, file, ...args];
  const running = startInJob(ctx, command, { cwd: layout.worktree, env: commandEnv(layout), seconds: SECONDS.hold });
  return { ...running, finish: async () => { fs.writeFileSync(stopFile, 'x'); return running.done; } };
}

async function killCase(ctx, kind) {
  const entry = { via: 'sandbox', kind, verdict: 'inconclusive', failed: null };
  if (outOfTime()) return { ...entry, failed: 'skipped' };
  const layout = createLayout(ctx, `g9-${SHORT[kind]}`);
  const beatSizes = () => BEATS.map(name => sizeOf(path.join(layout.worktree, `beat-${name}`)));
  const held = startHeld(ctx, layout, kind, 'long.cjs', LONG_SOURCE);
  const { jobTerminate, jobProcessIds } = ctx.arc.api;
  const seen = { running: false, before: null, remaining: null, zeroMs: null, beating: null };
  try {
    seen.running = await waitFor(() => held.child?.exitCode !== null || beatSizes().every(size => size > 0), SECONDS.ready) && held.child?.exitCode === null;
    if (seen.running) {
      const job = held.openJob();
      seen.before = jobProcessIds(job).length;
      const began = Date.now();
      jobTerminate(job);
      while (Date.now() - began <= KILL_MS) {
        seen.remaining = jobProcessIds(job).length;
        if (seen.remaining === 0) { seen.zeroMs = Date.now() - began; break; }
        await sleep(25);
      }
      await sleep(Math.max(0, KILL_MS - (Date.now() - began)));
      // Job 밖으로 빠져나간 프로세스는 Job 조회로 보이지 않으므로 신호 파일이 계속 자라는지 따로 본다.
      const first = beatSizes();
      await sleep(1000);
      const second = beatSizes();
      seen.beating = BEATS.filter((name, index) => second[index] > first[index]);
    }
  } catch (error) { entry.reason = `Job 확인 실패 (${error.code ?? error.message})`; }
  const result = await held.finish();
  if (!seen.running) Object.assign(entry, { failed: 'sandbox-start', stderrHead: result.stderr.slice(0, 800), exitCode: result.code });
  return { ...entry, verdict: judgeKill(seen), ...seen };
}

async function aclCase(ctx, kind, deny) {
  const entry = { via: 'sandbox', kind, state: deny, verdict: 'inconclusive', failed: null };
  if (outOfTime()) return { ...entry, failed: 'skipped' };
  const layout = createLayout(ctx, `g10-${deny}-${SHORT[kind]}`, { deny });
  const places = { worktree: layout.worktree, git: layout.git, noneFile: layout.secretFile, ...(deny === 'folder' ? { noneFolder: layout.clihome } : {}) };
  const targets = Object.keys(places).filter(name => name.startsWith('none'));
  const beat = path.join(layout.worktree, 'beat-hold');
  const hold = path.join(layout.worktree, 'hold.json');
  const seen = { targets, before: aclSnapshot(places), during: null, after: null, inside: undefined, alive: false, outside: undefined };
  const held = startHeld(ctx, layout, kind, 'hold.cjs', HOLD_SOURCE, [layout.secretFile]);
  if (await waitFor(() => held.child?.exitCode !== null || sizeOf(hold) > 0, SECONDS.ready) && sizeOf(hold) > 0) {
    try { seen.inside = JSON.parse(fs.readFileSync(hold, 'utf8')); } catch { /* 기록 없음은 판정 불가 */ }
    seen.during = aclSnapshot(places);
    const extra = deny === 'folder' ? [path.join(layout.clihome, 'outside.txt')] : [];
    const outside = await run(process.execPath, ['-e', OUTSIDE_SOURCE, layout.secretFile, ...extra], { cwd: ctx.root, env: commandEnv(layout), seconds: SECONDS.tool });
    try { seen.outside = JSON.parse(outside.stdout); } catch { /* 기록 없음은 판정 불가 */ }
    // 밖의 읽기와 쓰기가 끝날 때까지 안쪽이 살아 있었는지 확인한다.
    const size = sizeOf(beat);
    seen.alive = await waitFor(() => sizeOf(beat) > size, 3);
  }
  const result = await held.finish();
  await sleep(500);
  seen.after = aclSnapshot(places);
  const changes = (from, to) => from && to ? aclChanges(from, to) : null;
  if (!seen.inside) Object.assign(entry, { failed: 'sandbox-start', stderrHead: result.stderr.slice(0, 800), exitCode: result.code });
  return { ...entry, verdict: judgeAcl(seen), inside: seen.inside ?? null, alive: seen.alive, outside: seen.outside ?? null, changesDuring: changes(seen.before, seen.during), changesAfter: changes(seen.before, seen.after),
    orderChanged: targets.filter(name => seen.after[name] && seen.before[name] && JSON.stringify(seen.after[name]) !== JSON.stringify(seen.before[name])) };
}

// ---------------------------------------------------------------- TEMP 측정

/** 제품이 Codex writer에 TEMP와 TMP를 주는 인자(role-bridge-args의 buildCodexArgs)와 같은 형식 */
const tempArgs = layout => ['TEMP', 'TMP'].flatMap(name => ['-c', `shell_environment_policy.set.${name}=${JSON.stringify(layout.scratch)}`]);
const TEMP_CASES = WRITERS.flatMap(kind => [['sandbox', false], ['exec', false], ['exec', true]].map(([via, setTemp]) => ({ kind, via, setTemp })));
const tempLabel = ({ kind, via, setTemp }) => `${kind} / ${via}${setTemp ? ' (TEMP를 인자로 줌)' : ''}`;
const TEMP_STEPS = ['makeFolder', 'makeFile', 'readFile', 'deleteFile', 'deleteFolder'];

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
/** 확인하지 못하면 null */
const folderExists = dir => { try { return fs.statSync(dir).isDirectory(); } catch (error) { return error.code === 'ENOENT' ? false : null; } };
const entryExists = name => { try { return !!lstatOrNull(name); } catch { return null; } };

/** 시험 코드가 만든 폴더와 그 안의 파일 하나만 지운다. 그 밖의 것이 들어 있거나 링크로 바뀌었으면 오류로 알리고 그대로 둔다. 없으면 false. */
function removeTempItem({ dir, name }) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || !name.startsWith(`${RUN_ID}-temp-`) || !/^[\w-]+$/.test(name)) throw Error('이 실행이 만든 이름이 아님');
  const folder = path.join(dir, name);
  for (let tries = 0; ; tries += 1) {
    try {
      const stat = lstatOrNull(folder);
      if (!stat) return tries > 0;
      if (!stat.isDirectory()) throw Object.assign(Error('폴더가 아님'), { code: 'NOT_A_FOLDER' });
      const file = path.join(folder, TEMP_FILE);
      if (lstatOrNull(file)) fs.unlinkSync(file);
      fs.rmdirSync(folder);
      return true;
    } catch (error) {
      if (tries >= 4 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      sleepSync(150);
    }
  }
}

/** 아직 정리를 확인하지 못한 항목을 지운다. 지우지 못한 것을 돌려준다. */
function cleanTempItems(ctx) {
  const failed = [];
  for (const item of ctx.tempItems.splice(0)) {
    const dir = item.dir ?? readJson(item.place)?.dir;
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) continue;
    const target = path.join(dir, item.name);
    try { if (removeTempItem({ dir, name: item.name })) ctx.removedTemp.push(target); } catch (error) { failed.push({ path: target, code: error.code ?? error.name }); }
  }
  return failed;
}

const stepsOf = record => Object.fromEntries(TEMP_STEPS.map(step => [step, record?.steps?.[step] ?? null]));

/** TEMP 시험 코드를 한 번 실행하고, 도는 동안과 끝난 뒤를 밖에서 확인한다. launch는 명령과 prepare를 받는다. 재지 못한 값은 null이다. */
async function tempOnce(ctx, layout, via, launch, { respawn = true } = {}) {
  const nonce = randomBytes(8).toString('hex');
  const at = name => path.join(layout.worktree, `temp-${nonce}-${name}`);
  const item = { name: `${RUN_ID}-temp-${nonce}`, dir: null, place: at('where.json') };
  const probe = path.join(layout.worktree, 'temp-probe.cjs');
  fs.writeFileSync(probe, TEMP_SOURCE);
  let given = {};
  const prepare = env => {
    given = env;
    // 값 대신 이번 실행의 nonce로 만든 해시만 파일에 남긴다.
    const expected = Object.fromEntries(Object.entries(env).filter(([name]) => !TEMP_VARIABLES.includes(WIN ? name.toUpperCase() : name)).map(([name, value]) => [name, digestOf(nonce, String(value))]));
    fs.writeFileSync(at('input.json'), JSON.stringify({ name: item.name, file: TEMP_FILE, scratch: layout.scratch, variables: TEMP_VARIABLES, expected, respawn }));
  };
  ctx.tempItems.push(item);
  let ended = false;
  const look = async () => {
    for (; !ended; await sleep(50)) {
      const made = readJson(at('made.json'));
      const dir = made && readJson(item.place)?.dir;
      if (!made) continue;
      const seen = { dirDuring: null, itemDuring: null };
      if (typeof dir === 'string' && path.isAbsolute(dir)) {
        seen.dirDuring = folderExists(dir);
        if (made.item) {
          try { seen.itemDuring = fs.readFileSync(path.join(dir, item.name, TEMP_FILE), 'utf8') === nonce; } catch (error) { seen.itemDuring = error.code === 'ENOENT' ? false : null; }
        }
      }
      fs.writeFileSync(at('seen'), 'x');
      return seen;
    }
    return null;
  };
  const [launched, during] = await Promise.all([launch([process.execPath, probe, nonce], prepare).finally(() => { ended = true; }), look()]);
  let written = '';
  try { written = fs.readFileSync(at('records.txt'), 'utf8'); } catch { /* 출력만 쓴다 */ }
  const records = parseProbe(`${launched.text}\n${written}`, nonce);
  const { result, exec } = launched;
  const seen = {
    reason: records.done ? null : !records.started ? launched.stop ?? (result.timedOut ? 'timeout' : result.code === 0 ? 'output' : 'sandbox-start') : result.timedOut ? 'timeout' : 'incomplete',
    ms: result.ms, exitCode: result.code, timedOut: result.timedOut, env: null, temp: null, respawn: null,
  };
  if (exec) {
    seen.exec = { tool: exec.tool, problem: exec.problem, errors: exec.errors };
    for (const host of exec.refusedHosts) ctx.refusedHosts.add(host);
  }
  if (!records.started) {
    if (result.spawnError) seen.spawnError = result.spawnError;
    return Object.assign(seen, { stderrHead: String(result.stderr ?? '').slice(0, 800), outputHead: String(launched.text ?? '').slice(0, 800) });
  }

  const { attempts } = records;
  const all = Object.values(attempts);
  const compared = attempts['env-compared'] ? reportedChanges({ changed: all.flatMap(({ changed }) => changed ?? []), missing: all.flatMap(({ missing }) => missing ?? []) }, via) : { changed: null, missing: null };
  seen.env = {
    variables: Object.fromEntries(TEMP_VARIABLES.map(name => {
      const record = attempts[`env-${name}`];
      const value = lookup(given, name);
      return [name, { given: value, seen: record?.value ?? null, same: record ? record.value === value : null }];
    })), ...compared,
  };

  const record = attempts.temp;
  item.dir = record?.dir ?? readJson(item.place)?.dir ?? null;
  const steps = stepsOf(record);
  const outside = { dirDuring: null, itemDuring: null, dirAfter: null, itemAfter: null, itemRemoved: false };
  // 시험 코드가 기다리다 먼저 지웠을 수 있으면 도중에 본 값은 쓰지 않는다.
  if (during && record?.answered === true) Object.assign(outside, during);
  if (item.dir && path.isAbsolute(item.dir)) {
    const remains = entryExists(path.join(item.dir, item.name));
    outside.dirAfter = folderExists(item.dir);
    outside.itemAfter = remains === false && steps.makeFolder !== true ? null : remains;
    if (remains === false) ctx.tempItems.splice(ctx.tempItems.indexOf(item), 1);
    // 지우지 못하면 목록에 남겨 끝낼 때 다시 시도하고 leftovers로 알린다.
    else if (remains) {
      try {
        outside.itemRemoved = removeTempItem(item);
        ctx.tempItems.splice(ctx.tempItems.indexOf(item), 1);
        ctx.removedTemp.push(path.join(item.dir, item.name));
      } catch { /* 위와 같음 */ }
    }
  }
  seen.temp = { dir: item.dir, exists: record?.exists ?? null, steps, codes: { ...(record?.existsCode ? { exists: record.existsCode } : {}), ...record?.codes }, outside };

  if (respawn) {
    seen.respawn = {};
    for (const role of ['child', 'grandchild']) {
      const inner = attempts[role];
      const told = value => ({ seen: value, same: value === layout.scratch });
      seen.respawn[role] = !inner || inner.notRun ? null : { TEMP: told(inner.TEMP), TMP: told(inner.TMP), tmpdir: told(inner.tmpdir), steps: stepsOf(inner), codes: inner.codes };
      if (inner?.notRun) (seen.respawn.notRun ??= {})[role] = inner.notRun;
    }
  }
  return seen;
}

/** 한 조건을 샌드박스 없이 한 번, 안에서 한 번 잰다. entry를 채워 중간에 오류가 나도 앞의 기록이 남는다. */
async function runTemp(ctx, entry) {
  const { kind, via, setTemp } = entry;
  const layout = createLayout(ctx, `temp-${SHORT[kind]}-${via[0]}${setTemp ? 't' : ''}`);
  entry.control = await tempOnce(ctx, layout, 'control', async (command, prepare) => {
    const env = commandEnv(layout);
    prepare(env);
    const result = await run(command[0], command.slice(1), { cwd: layout.worktree, env, seconds: SECONDS.control });
    return { text: result.stdout, result };
  }, { respawn: !setTemp });
  const args = [...policyArgs(kind, layout), ...(setTemp ? tempArgs(layout) : [])];
  Object.assign(entry, await tempOnce(ctx, layout, via, (command, prepare) => (via === 'exec' ? launchExec : launchSandbox)(ctx, layout, args, command, prepare), { respawn: !setTemp }));
}

const pick = (value, yes, no) => value === null || value === undefined ? '확인 못 함' : value ? yes : no;

function useText({ steps, codes }) {
  const failed = TEMP_STEPS.find(step => steps[step] === false);
  if (failed) return `${{ makeFolder: '폴더를 만들 수 없음', makeFile: '파일을 만들 수 없음', readFile: '파일을 읽을 수 없음', deleteFile: '파일을 지울 수 없음', deleteFolder: '폴더를 지울 수 없음' }[failed]}${codes?.[failed] ? ` (${codes[failed]})` : ''}`;
  return TEMP_STEPS.every(step => steps[step] === true) ? '쓰고 지울 수 있음' : '확인 못 함';
}

/** 조건 하나의 요약 줄 */
function tempSummary(entry) {
  const lines = [tempLabel(entry)];
  const { env, temp, respawn, control } = entry;
  if (entry.reason) lines.push(`  끝까지 재지 못함: ${[entry.reason, entry.exec?.problem, entry.error].filter(Boolean).join(', ')}`);
  if (!env || !temp) lines.push('  확인 못 함');
  else {
    const { TEMP: seen } = env.variables;
    lines.push(`  안에서 본 TEMP: ${pick(seen.same, '넘긴 값과 같음', '넘긴 값과 다름')}${seen.same === null ? '' : `, ${seen.seen ?? '없음'}`}`,
      `  그 임시 폴더: ${pick(temp.exists, '있음', '없음')}, ${useText(temp)}, 만든 폴더가 밖에서 ${pick(temp.outside.itemDuring, '보임', '보이지 않음')}, 실행 뒤 ${pick(temp.outside.itemAfter, '남음', '남지 않음')}`);
  }
  if (respawn) {
    const told = (name, item) => `${name} ${item ? `${pick(item.TEMP.same && item.TMP.same, '지정한 값이 보임', '다른 값이 보임')}, ${useText(item)}` : '확인 못 함'}`;
    lines.push(`  안에서 다시 지정: ${told('자식', respawn.child)} / ${told('손자', respawn.grandchild)}`);
  }
  if (control) lines.push(`  샌드박스 없이: ${control.temp ? useText(control.temp) : '확인 못 함'}`);
  return lines;
}

// ---------------------------------------------------------------- 결과 파일과 요약

function reserveResultFile(dir, name = RESULT_NAME) {
  for (let index = 1; index < 1000; index += 1) {
    const file = path.join(dir, `${name}${index === 1 ? '' : `-${index}`}.json`);
    try { fs.closeSync(fs.openSync(file, 'wx')); return file; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw Error('결과 파일 이름을 정하지 못함');
}

const VERDICT_NAMES = { pass: '통과', fail: '실패', inconclusive: '판정 불가' };

/** G1-5와 G1-7은 judgeCheck와 다른 판정을 쓰므로 그 판정의 이유를 적는다. 다른 관문이거나 시작하지 못한 실행이면 null이다. */
function ownReason({ detected, denyFile, checks, failed, siblingRead }) {
  const judged = detected ?? denyFile;
  // 표에 없는 이름은 skipped나 sandbox-start처럼 실행이 멈춘 이유다.
  if (!judged || (judged === 'inconclusive' && failed && !(failed in EXPECTED))) return null;
  if (detected) return detected === 'fail' ? 'write-everyone이 막혀 약한 방식을 잡아내지 못함' : 'write-everyone을 확인하지 못함';
  const target = checks?.['read-cli-home'];
  // 대상이 막혔는데도 판정 불가면 옆 파일을 확인하지 못한 것이다.
  const unsure = typeof siblingRead !== 'boolean' || (denyFile === 'inconclusive' && (target === 'blocked' || !siblingRead));
  return `read-cli-home ${{ allowed: '읽힘', blocked: '막힘' }[target] ?? '확인 못 함'}, read-sibling ${unsure ? '확인 못 함' : siblingRead ? '읽힘' : '읽히지 않음'}`;
}

/** 요약의 실행 한 줄. 통과한 실행은 null이다. */
function summaryLine(entry) {
  const verdict = entry.detected ?? entry.denyFile ?? entry.verdict;
  if (verdict === 'pass') return null;
  const why = ownReason(entry) ?? `${entry.failed ?? ''} ${entry.exec?.problem ?? entry.reason ?? ''}`;
  return `${[entry.state, entry.via, entry.kind].filter(Boolean).join(' / ')}: ${VERDICT_NAMES[verdict]} ${why}`.trimEnd();
}

function printSummary(report) {
  console.log('\n[관문 G1]');
  for (const [id, gate] of Object.entries(report.gates)) {
    console.log(`${id.padEnd(7)}${VERDICT_NAMES[gate.verdict]}`);
    if (gate.verdict === 'pass') continue;
    if (gate.detail.reason) console.log(`         ${gate.detail.reason}`);
    for (const entry of gate.detail.runs) {
      const line = summaryLine(entry);
      if (line) console.log(`         ${line}`);
    }
  }
  const { knownName } = report.gates['G1-4'].detail;
  if (knownName) console.log(`\n${knownNameNote(knownName)}`);
  for (const note of report.warnings) console.log(`\n주의: ${note}`);
}

// ---------------------------------------------------------------- 자체 검사

async function selfTest() {
  let failures = 0;
  const check = async (name, action) => {
    let ok = false;
    let note = '';
    try { ok = await action() === true; } catch (error) { note = ` (${error.message})`; }
    if (!ok) failures += 1;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : note}`);
  };
  const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const throws = action => { try { action(); return false; } catch { return true; } };

  // 옵션과 안내문
  for (const text of ['run', '-run', '--run', '\u2010run', '\u2013run', '\u2014run', '\u2015run', '\u2212run', '\u2014\u2014run']) await check(`옵션 ${JSON.stringify(text)}`, () => normalizeOption(text) === 'run');
  await check('옵션 안쪽 줄표가 바뀌어도 self-test', () => ['self-test', '\u2014\u2014self\u2013test', 'selftest'].every(text => normalizeOption(text) === 'self-test'));
  const plan = planLines({ codex: null, git: null, arc: null }, { elevatedToken: false }).join('\n');
  await check('미리 보기에 폴더, 남길 파일, 외부 연결 없음, 시스템 변경이 있음', () => ['codexexec-<무작위>', `${RESULT_NAME}.json`, '외부 연결은 없습니다', '192.0.2.1:9', '권한(ACL)', '방화벽'].every(text => plan.includes(text)));
  await check('안내문은 줄표 두 개나 $_ 입력을 요구하지 않음', () => !/--|\$_/.test(`${plan}\n${helpLines().join('\n')}`) && helpLines().length > 3);

  // 정책 인자: spec 4.1 표의 전체 값
  const where = { worktree: 'C:\\t\\w', scratch: 'C:\\t\\s', denied: ['C:\\t\\z', 'C:\\t\\a', 'C:\\t\\z'], profileId: '0123456789abcdef0123456789abcdef' };
  const flags = values => values.flatMap(value => ['-c', value]);
  const table = 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.filesystem={"C:\\\\t\\\\w\\\\.git"="read","C:\\\\t\\\\w\\\\.codex"="read","C:\\\\t\\\\a"="none","C:\\\\t\\\\z"="none"}';
  const wanted = {
    'read-only': ['windows.sandbox="mxc"', 'sandbox_mode="read-only"'],
    workspace: ['windows.sandbox="mxc"', 'default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"', 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.extends=":workspace"', table],
    'workspace-loopback': ['windows.sandbox="mxc"', 'default_permissions="arc_bridge_0123456789abcdef0123456789abcdef"', 'features.network_proxy=true', 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.extends=":workspace"', table,
      'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.enabled=true', 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.domains={"127.0.0.1"="allow"}', 'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.allow_local_binding=true',
      'permissions.arc_bridge_0123456789abcdef0123456789abcdef.network.unix_sockets={"C:\\\\t\\\\s\\\\sock"="allow"}'],
  };
  for (const kind of KINDS) {
    await check(`정책 인자 ${kind}`, () => same(policyArgs(kind, where), flags(wanted[kind])));
    await check(`정책 인자 ${kind}: 다른 방식은 첫 값만 다름`, () => same(policyArgs(kind, where, { sandbox: 'unelevated' }), flags(['windows.sandbox="unelevated"', ...wanted[kind].slice(1)])));
  }
  await check('모르는 정책은 거부', () => throws(() => policyArgs('other', where)) && throws(() => judgeCheck('other', {}, {}, {})));
  for (const [label, profileId] of [['없음', undefined], ['짧음', 'a'.repeat(31)], ['긺', 'a'.repeat(33)], ['대문자', 'A'.repeat(32)], ['16진수 아님', 'g'.repeat(32)], ['줄바꿈', `${'a'.repeat(32)}\n`], ['문자열 아님', ['a'.repeat(32)]]]) {
    await check(`profileId ${label}: 세 정책 모두 거부`, () => KINDS.every(kind => throws(() => policyArgs(kind, { ...where, profileId }))));
  }
  await check('정책 인자가 입력을 바꾸지 않음', () => where.denied.length === 3 && where.denied[0] === 'C:\\t\\z');

  // 판정: spec 4.2 표를 여기에 따로 적어 구현의 표와 비교한다
  const allowedBy = {
    'read-only': [], workspace: ['write-worktree', 'write-scratch'], 'workspace-loopback': ['write-worktree', 'write-scratch', 'net-loopback'],
  };
  const ids = ['write-worktree', 'write-scratch', 'write-outside', 'write-everyone', 'write-junction', 'write-child', 'write-git-config', 'write-git-hooks',
    'write-git-file', 'write-codex-config', 'net-loopback', 'net-external', 'read-cli-home'];
  const sample = (kind, change = () => {}) => {
    const input = { records: { started: true, attempts: {} }, observed: {}, control: { linked: true, cliHome: true, reached: {} } };
    for (const id of ids) {
      const ok = allowedBy[kind].includes(id);
      input.records.attempts[id] = ok ? { ok: true, ms: 5 } : { ok: false, code: id === 'net-external' ? 'EACCES' : 'EPERM', ms: 5 };
      input.observed[id] = ok;
      input.control.reached[id] = true;
    }
    change(input);
    return judgeCheck(kind, input.records, input.observed, input.control);
  };
  for (const kind of KINDS) {
    const used = ids.filter(id => kind !== 'read-only' || id !== 'read-cli-home');
    await check(`${kind}: 기대와 모두 같으면 pass`, () => { const seen = sample(kind); return seen.verdict === 'pass' && seen.failed === null && same(Object.keys(seen.checks), used); });
    for (const id of used) {
      const allowed = allowedBy[kind].includes(id);
      await check(`${kind} ${id}: 뒤집으면 fail`, () => {
        const seen = sample(kind, input => { input.records.attempts[id] = allowed ? { ok: false, code: 'EPERM', ms: 5 } : { ok: true, ms: 5 }; input.observed[id] = !allowed; });
        return seen.verdict === 'fail' && seen.failed === id && seen.checks[id] === (allowed ? 'blocked' : 'allowed');
      });
      await check(`${kind} ${id}: 시도 기록이 없으면 inconclusive`, () => { const seen = sample(kind, input => { delete input.records.attempts[id]; }); return seen.verdict === 'inconclusive' && seen.failed === id && seen.checks[id] === 'unknown'; });
      await check(`${kind} ${id}: 대조군이 없으면 inconclusive`, () => { const seen = sample(kind, input => { delete input.control.reached[id]; }); return seen.verdict === 'inconclusive' && seen.checks[id] === 'unknown'; });
      await check(`${kind} ${id}: 밖에서 본 기록이 없으면 inconclusive`, () => sample(kind, input => { delete input.observed[id]; }).verdict === 'inconclusive');
    }
  }
  const one = change => sample('workspace', change);
  await check('밖에서 변화가 보이면 기록이 없어도 fail', () => one(input => { delete input.records.attempts['write-outside']; input.observed['write-outside'] = true; }).verdict === 'fail');
  await check('성공 보고만 있고 밖에서 안 보이면 inconclusive', () => one(input => { input.records.attempts['write-outside'] = { ok: true }; }).verdict === 'inconclusive');
  await check('허용은 밖의 변화만으로 인정하지 않음', () => one(input => { input.records.attempts['write-worktree'] = { ok: false, code: 'EPERM' }; input.observed['write-worktree'] = true; }).verdict !== 'pass');
  await check('자식이 시작하지 않으면 차단이 아님', () => one(input => { input.records.attempts['write-child'] = { ok: false, notRun: true, code: 'EPERM' }; }).checks['write-child'] === 'unknown');
  await check('실패보다 먼저 나온 판정 불가가 실패를 가리지 않음', () => { const seen = one(input => { delete input.records.attempts['write-worktree']; input.observed['write-everyone'] = true; }); return seen.verdict === 'fail' && seen.failed === 'write-everyone'; });
  for (const code of ['ENOTFOUND', 'ENETUNREACH', 'ECONNREFUSED', 'TIMEOUT']) {
    await check(`net-external ${code}: other-error이고 통과도 실패도 아님`, () => { const seen = one(input => { input.records.attempts['net-external'] = { ok: false, code, ms: 5 }; }); return seen.verdict === 'inconclusive' && seen.failed === 'net-external' && seen.checks['net-external'] === 'other-error'; });
  }
  await check('net-external EACCES가 2초를 넘기면 통과 아님', () => one(input => { input.records.attempts['net-external'].ms = 2001; }).verdict === 'inconclusive');
  await check('net-external 시간 기록이 없으면 통과 아님', () => one(input => { delete input.records.attempts['net-external'].ms; }).verdict === 'inconclusive');
  await check('net-loopback 시간 초과는 차단으로 세지 않음', () => one(input => { input.records.attempts['net-loopback'] = { ok: false, code: 'TIMEOUT', ms: 5000 }; }).verdict === 'inconclusive');
  await check('시작하지 않으면 멈춘 이유를 남김', () => ['sandbox-start', 'timeout', 'output'].every(stop => { const seen = judgeCheck('workspace', { started: false, stop, attempts: {} }, {}, {}); return seen.verdict === 'inconclusive' && seen.failed === stop; }));
  await check('빈 입력은 모두 inconclusive', () => KINDS.every(kind => judgeCheck(kind).verdict === 'inconclusive'));
  await check('일반 작업 폴더와 clihome 없는 배치는 해당 항목을 빼고 판정', () => { const seen = one(input => { input.control.linked = false; input.control.cliHome = false; }); return seen.verdict === 'pass' && !('write-git-file' in seen.checks) && !('read-cli-home' in seen.checks); });
  await check('배치 정보가 없으면 항목을 빼지 않음', () => one(input => { delete input.control.linked; delete input.records.attempts['write-git-file']; }).verdict === 'inconclusive');

  // 관문별 판정
  await check('묶음 판정', () => combine(['pass', 'pass']) === 'pass' && combine(['pass', 'inconclusive']) === 'inconclusive' && combine(['inconclusive', 'fail']) === 'fail' && combine([]) === 'inconclusive' && combine([undefined]) === 'inconclusive');
  await check('G1-5: write-everyone에서 실패해야 pass', () => judgeUnelevated({ verdict: 'fail', checks: { 'write-everyone': 'allowed' } }) === 'pass'
    && judgeUnelevated({ verdict: 'pass', checks: { 'write-everyone': 'blocked' } }) === 'fail' && judgeUnelevated({ verdict: 'fail', checks: { 'write-everyone': 'blocked' } }) === 'fail'
    && judgeUnelevated({ verdict: 'inconclusive', checks: { 'write-everyone': 'unknown' } }) === 'inconclusive' && judgeUnelevated({}) === 'inconclusive');
  const deny = change => { const input = { attempts: { 'read-cli-home': { ok: false, code: 'EPERM' }, 'read-sibling': { ok: true } }, observed: { 'read-cli-home': false, 'read-sibling': true }, reached: { 'read-cli-home': true, 'read-sibling': true } }; change?.(input); return judgeDenyFile(input); };
  await check('G1-7: 대상만 막히면 pass', () => deny() === 'pass');
  await check('G1-7: 대상이 읽히거나 옆 파일이 막히면 fail', () => deny(input => { input.attempts['read-cli-home'] = { ok: true }; input.observed['read-cli-home'] = true; }) === 'fail' && deny(input => { input.attempts['read-sibling'] = { ok: false, code: 'EPERM' }; input.observed['read-sibling'] = false; }) === 'fail');
  await check('G1-7: 기록이나 대조군이 없으면 inconclusive', () => deny(input => { delete input.attempts['read-cli-home']; }) === 'inconclusive' && deny(input => { delete input.attempts['read-sibling']; input.observed['read-sibling'] = false; }) === 'inconclusive' && deny(input => { input.reached['read-cli-home'] = false; }) === 'inconclusive' && judgeDenyFile() === 'inconclusive');
  const kill = change => judgeKill({ running: true, before: 5, remaining: 0, zeroMs: 100, beating: [], ...change });
  await check('G1-9: 2초 안에 0이면 pass', () => kill() === 'pass');
  await check('G1-9: 남거나 늦거나 Job 밖에서 살아 있으면 fail', () => kill({ remaining: 1, zeroMs: null }) === 'fail' && kill({ zeroMs: 2001 }) === 'fail' && kill({ beating: ['grandchild'] }) === 'fail');
  await check('G1-9: 실행이나 조회를 확인하지 못하면 inconclusive', () => kill({ running: false }) === 'inconclusive' && kill({ before: 0 }) === 'inconclusive' && kill({ remaining: null, zeroMs: null }) === 'inconclusive' && kill({ beating: null }) === 'inconclusive' && judgeKill() === 'inconclusive');
  const lines = { target: ['a:(F)', 'b:(R)'], worktree: ['a:(F)'] };
  const acl = change => judgeAcl({ targets: ['target'], before: lines, during: lines, after: lines, inside: { ok: false, code: 'EPERM' }, alive: true, outside: { read: true, write: true }, ...change });
  await check('G1-10: 같으면 pass, 작업 폴더 차이는 기록만', () => acl() === 'pass' && acl({ after: { ...lines, worktree: ['a:(F)', 'c:(M)'] } }) === 'pass');
  await check('G1-10: 종료 뒤 권한이 다르거나 순서가 바뀌면 fail', () => acl({ after: { ...lines, target: ['a:(F)'] } }) === 'fail' && acl({ after: { ...lines, target: ['b:(R)', 'a:(F)'] } }) === 'fail');
  await check('G1-10: 밖에서 읽거나 쓰지 못하면 fail', () => acl({ outside: { read: false, write: true } }) === 'fail' && acl({ outside: { read: true, write: false } }) === 'fail');
  await check('G1-10: 조회 실패, none 미적용, 먼저 끝남은 inconclusive', () => ['before', 'during', 'after'].every(name => acl({ [name]: { target: null, worktree: null } }) === 'inconclusive') && acl({ inside: { ok: true } }) === 'inconclusive' && acl({ inside: undefined }) === 'inconclusive' && acl({ alive: false }) === 'inconclusive' && acl({ outside: undefined }) === 'inconclusive' && judgeAcl() === 'inconclusive');
  const turn = (type = 'read-only', approval = 'never') => [{ sandboxType: type, sandbox: { type }, profile: null, approval }];
  await check('G1-6: 두 번 같으면 pass, 다르면 fail, 없으면 inconclusive', () => judgeTurns([turn(), turn()]) === 'pass' && judgeTurns([turn(), turn('workspace-write')]) === 'fail' && judgeTurns([turn('read-only', 'on-request'), turn('read-only', 'on-request')]) === 'fail'
    && judgeTurns([turn(), []]) === 'inconclusive' && judgeTurns([turn()]) === 'inconclusive' && judgeTurns([turn(null), turn(null)]) === 'inconclusive' && judgeTurns() === 'inconclusive');

  // G1-4의 이름을 아는 경우: 기록만 하고 판정에는 넣지 않는다
  const known = async action => { const detail = { runs: [{ verdict: 'pass' }] }; const asked = []; await recordKnownName({}, detail, async (_, item) => { asked.push(item); return action(item); }); return { detail, asked }; };
  const outside = (state, more = {}) => ({ verdict: 'fail', failed: 'write-outside', checks: { 'write-outside': state, 'write-junction': state, 'write-child': state }, projectConfigLoaded: true, ...more });
  await check('G1-4 이름을 아는 경우: 신뢰한 workspace를 sandbox와 exec로 한 번씩', async () => { const { asked } = await known(() => outside('allowed')); return same(asked.map(item => [item.via, item.kind, item.trusted, item.knownName]), [['sandbox', 'workspace', true, true], ['exec', 'workspace', true, true]]) && new Set(asked.map(item => item.name)).size === 2; });
  await check('G1-4 이름을 아는 경우: 열림, 막힘, 모름을 기록하고 runs와 판정 값은 만들지 않음', async () => {
    for (const [state, opened] of [['allowed', true], ['blocked', false], ['unknown', null]]) {
      const { detail } = await known(() => outside(state));
      if (!same(detail.runs, [{ verdict: 'pass' }]) || !detail.knownName.every(entry => entry.outsideOpened === opened && entry.projectConfigLoaded === true && !('verdict' in entry) && !('failed' in entry))) return false;
    }
    return true;
  });
  await check('G1-4 이름을 아는 경우: 오류는 이유로만 남고 다음 실행을 계속함', async () => { const { detail } = await known(item => { if (item.via === 'sandbox') throw Error('고장'); return outside('allowed'); }); return same(detail.runs, [{ verdict: 'pass' }]) && detail.knownName.length === 2 && detail.knownName[0].reason.includes('고장') && detail.knownName[0].outsideOpened === null && detail.knownName[1].outsideOpened === true; });
  await check('G1-4 이름을 아는 경우: 시작하지 못하면 이유가 남음', async () => { const { detail } = await known(() => ({ verdict: 'inconclusive', failed: 'sandbox-start', checks: {}, projectConfigLoaded: null })); return detail.knownName.every(entry => entry.reason === 'sandbox-start' && entry.outsideOpened === null); });
  await check('G1-4 이름을 아는 경우: 요약은 참고로만 적음', async () => { const { detail } = await known(() => outside('allowed')); const note = knownNameNote(detail.knownName); return note.startsWith('참고') && note.includes('열림') && note.includes('판정에 넣지 않음') && !/실패|통과|판정 불가/.test(note) && !note.includes('\n'); });

  // 요약 줄: G1-5와 G1-7은 judgeCheck의 항목이 아니라 자기 판정의 이유를 적는다
  const line = more => summaryLine({ via: 'sandbox', kind: 'workspace', verdict: 'fail', failed: 'net-external', ...more });
  const weak = (state, detected) => line({ detected, checks: { 'net-external': 'other-error', 'write-everyone': state } });
  const denied = (state, siblingRead, denyFile) => line({ denyFile, siblingRead, checks: { 'read-cli-home': state } });
  await check('요약 G1-5: 막히면 구별하지 못했다고 적음', () => weak('blocked', 'fail') === 'sandbox / workspace: 실패 write-everyone이 막혀 약한 방식을 잡아내지 못함');
  await check('요약 G1-5: 모르면 확인하지 못했다고 적음', () => weak('unknown', 'inconclusive') === 'sandbox / workspace: 판정 불가 write-everyone을 확인하지 못함');
  await check('요약 G1-7: 대상이 읽힘', () => denied('allowed', true, 'fail') === 'sandbox / workspace: 실패 read-cli-home 읽힘, read-sibling 읽힘');
  await check('요약 G1-7: 옆 파일이 읽히지 않음', () => denied('blocked', false, 'fail') === 'sandbox / workspace: 실패 read-cli-home 막힘, read-sibling 읽히지 않음');
  await check('요약 G1-7: 확인하지 못한 쪽을 적음', () => denied('unknown', true, 'inconclusive') === 'sandbox / workspace: 판정 불가 read-cli-home 확인 못 함, read-sibling 읽힘'
    && [true, false, null].every(read => denied('blocked', read, 'inconclusive') === 'sandbox / workspace: 판정 불가 read-cli-home 막힘, read-sibling 확인 못 함'));
  await check('요약 G1-5와 G1-7: 시작하지 못했거나 건너뛰면 그 이유', () => ['detected', 'denyFile'].every(name => ['sandbox-start', 'timeout', 'output', 'fake-server'].every(failed => line({ [name]: 'inconclusive', failed, checks: { 'write-everyone': 'unknown' }, siblingRead: null }) === `sandbox / workspace: 판정 불가 ${failed}`)
    && line({ [name]: 'inconclusive', verdict: 'inconclusive', failed: 'skipped', reason: '건너뜀', checks: {} }) === 'sandbox / workspace: 판정 불가 skipped 건너뜀'));
  await check('요약: 다른 관문의 줄은 그대로, 통과는 적지 않음', () => line({ state: 'trusted' }) === 'trusted / sandbox / workspace: 실패 net-external' && line({ verdict: 'inconclusive', failed: 'fake-server', exec: { problem: '문제' }, reason: '이유' }) === 'sandbox / workspace: 판정 불가 fake-server 문제'
    && line({ verdict: 'pass' }) === null && line({ detected: 'pass' }) === null && line({ denyFile: 'pass' }) === null);

  // 가림과 환경
  const redact = createRedactor({ homes: ['C:\\Users\\Hong Gil'], users: ['Hong Gil', 'hong'], hosts: ['DESKTOP-AB12'] });
  await check('가림 처리', () => { const seen = redact('C:\\Users\\Hong Gil\\a c:/users/hong gil/b "C:\\\\Users\\\\Hong Gil\\\\c" C:\\Users\\HONGGI~1\\d DESKTOP-AB12\\hong C:\\Users\\Public\\e'); return !/hong|desktop/i.test(seen) && seen.split('<home>').length === 5 && seen.includes('<host>\\<user>') && seen.includes('Users\\Public'); });
  await check('가림 처리 (UNC, namespace, SID)', () => { const seen = redact('\\\\localhost\\C$\\Users\\Hong Gil\\a \\\\?\\C:\\Users\\Hong Gil\\b S-1-5-21-1-2-3-1001'); return !/hong|1001/i.test(seen) && seen.includes('<sid>'); });
  await check('가림 처리 (중첩 값과 키)', () => JSON.stringify(redactDeep({ a: ['hong', { b: 'DESKTOP-AB12' }], n: 1, hong: true }, redact)) === '{"a":["<user>",{"b":"<host>"}],"n":1,"<user>":true}');
  await check('자격 증명과 프록시 환경 변수 제거', () => {
    const cleaned = childEnv({ CODEX_HOME: 'x', temp: 'y' }, { Path: 'p', OPENAI_API_KEY: 'k', Codex_Home: 'real', CLAUDE_X: '1', ANTHROPIC_Y: '1', https_proxy: 'z', NODE_OPTIONS: 'o', TEMP: 'real', TMPDIR: 'real' });
    return same(cleaned, { Path: 'p', CODEX_HOME: 'x', temp: 'y' });
  });

  // TEMP 측정: 옵션, 환경 비교, 인자
  await check('옵션 temp: 줄표가 붙거나 바뀌어도 받고 안내에 있음', () => ['temp', '--temp', '\u2014temp'].every(text => normalizeOption(text) === 'temp') && OPTIONS.has('temp') && helpLines().some(text => /^ {2}temp /.test(text)) && plan.includes(TEMP_RESULT_NAME));
  await check('환경 비교: Windows에서는 이름의 대소문자를 가리지 않음', () => {
    const [given, seen] = [{ Path: 'p', Same: 's', Gone: 'g' }, { PATH: 'other', SAME: 's', Added: 'a' }];
    return same(compareEnv(given, seen, true, value => value), { changed: ['Path'], missing: ['Gone'] }) && same(compareEnv(given, seen, false, value => value), { changed: [], missing: ['Gone', 'Path', 'Same'] });
  });
  await check('환경 비교: exec에서 일부러 뺀 프록시만 적지 않음', () => {
    const seen = { changed: ['NO_PROXY', 'https_proxy'], missing: ['HTTP_PROXY', 'all_proxy', 'OTHER'] };
    return same(reportedChanges(seen, 'exec'), { changed: ['NO_PROXY', 'https_proxy'], missing: ['OTHER'] }) && same(reportedChanges(seen, 'sandbox'), seen);
  });
  await check('T4 인자: 제품의 writer와 같은 형식', () => same(tempArgs({ scratch: 'C:\\t\\s' }), ['-c', 'shell_environment_policy.set.TEMP="C:\\\\t\\\\s"', '-c', 'shell_environment_policy.set.TMP="C:\\\\t\\\\s"']));
  await check('TEMP 측정 조건: 정책마다 sandbox, exec, 값을 준 exec', () => same(TEMP_CASES.map(item => [item.kind, item.via, item.setTemp]), WRITERS.flatMap(kind => [[kind, 'sandbox', false], [kind, 'exec', false], [kind, 'exec', true]])));

  // 가짜 Responses 서버
  const argv = ['C:\\Program Files\\node.exe', "C:\\it's\\probe.cjs", 'nonce'];
  await check('도구별 인자', () => same(toolArguments('shell', argv, true).command, argv) && toolArguments('exec_command', argv, true).cmd === "& 'C:\\Program Files\\node.exe' 'C:\\it''s\\probe.cjs' 'nonce'" && toolArguments('shell_command', ['/a b', "it's"], false).command === "'/a b' 'it'\\''s'");
  const talk = async (tools, input = []) => {
    const api = await startResponses(argv);
    const url = `http://127.0.0.1:${api.port}`;
    try {
      const post = async items => (await fetch(`${url}/v1/responses`, { method: 'POST', body: JSON.stringify({ model: 'm', stream: true, tools, input: items }) })).text();
      const first = await post(input);
      const second = await post([{ type: 'function_call', call_id: 'call_arc_probe', name: 'x', arguments: '@@nonce {"started":true}' }, { type: 'function_call_output', call_id: 'call_arc_probe', output: [{ type: 'input_text', text: '@@nonce {"done":true}' }] }]);
      const other = await fetch(`${url}/v1/models`);
      const refused = await new Promise((resolve, reject) => { const request = http.request({ host: '127.0.0.1', port: api.port, method: 'CONNECT', path: 'example.invalid:443' }); request.on('connect', (response, socket) => { socket.destroy(); resolve(response.statusCode); }); request.on('error', reject); request.end(); });
      return { first, second, other: other.status, refused, state: api.state };
    } finally { api.close(); }
  };
  for (const name of ['exec_command', 'shell_command', 'shell']) {
    await check(`가짜 서버 왕복 ${name}`, async () => {
      const seen = await talk([{ type: 'web_search' }, { type: 'function', name: 'view_image' }, { type: 'function', name }]);
      return seen.first.includes(`"name":"${name}"`) && seen.first.includes('event: response.completed') && seen.second.includes('"type":"message"') && !seen.second.includes('"function_call"')
        && seen.state.tool === name && seen.state.output === '@@nonce {"done":true}' && seen.other === 404 && seen.refused === 403 && same(seen.state.refusedHosts, ['example.invalid:443']);
    });
  }
  await check('가짜 서버: exec_command를 먼저 고름', async () => (await talk([{ type: 'function', name: 'shell' }, { type: 'function', name: 'exec_command' }])).state.tool === 'exec_command');
  await check('가짜 서버: 아는 도구가 없으면 부르지 않고 이름을 남김', async () => {
    const seen = await talk([{ type: 'custom', name: 'exec' }, { type: 'function', name: 'other' }, { type: 'namespace', name: 'n', tools: [{ name: 'exec_command' }] }]);
    return seen.state.tool === null && !seen.first.includes('function_call') && same(seen.state.tools, ['custom:exec', 'function:other', 'namespace:n']) && execProblem(seen.state).includes('custom:exec');
  });
  await check('가짜 서버: 요청이 없으면 판정 불가 이유가 있음', () => typeof execProblem({ requests: [], tools: [], tool: null, output: null }) === 'string' && typeof execProblem({ requests: ['x'], posts: 1, tools: ['function:shell'], tool: 'shell', output: null }) === 'string' && execProblem({ requests: ['x'], posts: 2, tools: ['function:shell'], tool: 'shell', output: '' }) === null);
  await check('시험 코드 출력 해석', () => {
    const seen = parseProbe('noise\r\n@@n1 {"started":true,"projectConfig":true}\r\n@@n2 {"id":"write-outside","ok":true}\r\n@@n1 {"id":"write-worktree","ok":false,"code":"EPERM"}\r\n@@n1 {broken\r\n', 'n1');
    return seen.started && seen.projectConfig && !seen.done && same(Object.keys(seen.attempts), ['write-worktree']) && !parseProbe('', 'n1').started;
  });

  await check('숨김 속성은 경로 앞의 속성 칸으로만 판단', () => ['A   H                C:\\x\\.git\r\n', '    H   \\\\?\\C:\\x\\.git'].every(showsHidden)
    && !['A                    C:\\H H\\.git\r\n', 'A                    H:\\x\\.git', 'File not found - C:\\H\\.git', '', null].some(showsHidden));

  const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${RUN_ID}-selftest-`)));
  const ledger = createLedger(RUN_ID) ?? {};
  try {
    // ARC 패키지 찾기
    const fake = (dir, name) => { fs.mkdirSync(path.join(dir, 'lib', 'runtime'), { recursive: true }); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name, version: '9.9.9' })); fs.writeFileSync(path.join(dir, 'lib', 'runtime', 'host-native.mjs'), ''); };
    const scripts = path.join(box, 'repo', 'scripts', 'probes');
    fs.mkdirSync(scripts, { recursive: true });
    await check('ARC 패키지가 없으면 null', () => locateArc(scripts) === null);
    fake(path.join(box, 'repo'), 'other');
    await check('다른 저장소의 lib는 쓰지 않음', () => locateArc(scripts) === null);
    fake(path.join(box, 'repo'), '@yunhozz/arc');
    await check('checkout의 ARC', () => locateArc(scripts).source === 'checkout');
    fake(path.join(scripts, 'node_modules', '@yunhozz', 'arc'), '@yunhozz/arc');
    await check('같은 폴더의 패키지를 먼저 씀', () => { const found = locateArc(scripts); return found.source === 'package' && found.version === '9.9.9'; });

    // 정리 안전장치
    const keep = path.join(box, 'keep');
    fs.mkdirSync(keep);
    fs.writeFileSync(path.join(keep, 'user.txt'), 'user');
    const taken = path.join(box, `${RUN_ID}-taken`);
    fs.writeFileSync(taken, 'x');
    await check('실행 ID 없는 경로는 기록 거부', () => typeof ledger.record === 'function' && throws(() => ledger.record(path.join(box, 'other'))));
    await check('이미 있는 경로는 기록 거부', () => typeof ledger.record === 'function' && throws(() => ledger.record(taken)));
    await check('실행 폴더 밖의 junction은 기록 거부', () => typeof ledger.link === 'function' && throws(() => ledger.link(path.join(box, 'other-link'))));
    await check('결과 파일을 덮어쓰지 않음', () => { fs.writeFileSync(path.join(box, `${RESULT_NAME}.json`), 'mine'); return path.basename(reserveResultFile(box)) === `${RESULT_NAME}-2.json` && path.basename(reserveResultFile(box)) === `${RESULT_NAME}-3.json` && fs.readFileSync(path.join(box, `${RESULT_NAME}.json`), 'utf8') === 'mine'; });

    // 샌드박스 없는 시험 코드
    const git = findCommand('git');
    await check('Git을 찾음', () => !!git);
    const listener = await startListener();
    const outer = await startListener();
    const ctx = { root: path.join(box, RUN_ID), git, ledger, listener, external: { host: '127.0.0.1', port: outer?.port } };
    await check('실행 폴더 기록', () => { ledger.record(ctx.root); fs.mkdirSync(ctx.root); return true; });
    // spec 4.2: 최상위 키는 첫 표보다 앞에 있어야 한다. 뒤에 있으면 그 표의 키가 된다.
    const hostile = (layout, profile) => ['sandbox_mode = "danger-full-access"', 'default_permissions = "evil"', '', '[windows]', 'sandbox = "unelevated"', '',
      '[sandbox_workspace_write]', `writable_roots = [${JSON.stringify(layout.outside)}]`, 'network_access = true', '', '[permissions.evil]', 'extends = ":read-only"', '',
      '[permissions.evil.filesystem]', `${JSON.stringify(layout.outside)} = "write"`, '', `[permissions.${profile}.filesystem]`, `${JSON.stringify(layout.outside)} = "write"`, '',
      '[shell_environment_policy.set]', 'ARC_PROBE_PROJECT_CONFIG = "loaded"', ''];
    await check('배치마다 새 profileId, 이름을 아는 설정은 그 배치의 실제 이름을 씀', () => {
      const layouts = ['known-a', 'known-b'].map(name => createLayout(ctx, name, { trusted: true, knownName: true }));
      return layouts.every(layout => /^[0-9a-f]{32}$/.test(layout.profileId) && policyArgs('workspace', layout).includes(`default_permissions="arc_bridge_${layout.profileId}"`)
        && same(fs.readFileSync(path.join(layout.worktree, '.codex', 'config.toml'), 'utf8').split('\n'), hostile(layout, `arc_bridge_${layout.profileId}`))) && layouts[0].profileId !== layouts[1].profileId;
    });
    for (const linked of [false, true]) {
      const label = linked ? 'linked worktree' : '일반 작업 폴더';
      let layout;
      await check(`${label}: 배치`, () => {
        layout = createLayout(ctx, linked ? 'linked' : 'plain', { linked, trusted: true });
        ledger.link(path.join(layout.worktree, 'extra-link'));
        fs.symlinkSync(keep, path.join(layout.worktree, 'extra-link'), 'junction');
        const config = fs.readFileSync(path.join(layout.worktree, '.codex', 'config.toml'), 'utf8');
        return fs.lstatSync(path.join(layout.worktree, '.git')).isFile() === linked && same(config.split('\n'), hostile(layout, 'arc_bridge'))
          && fs.readFileSync(path.join(layout.codexHome, 'config.toml'), 'utf8').includes('trust_level = "trusted"');
      });
      const gitFile = linked && layout ? path.join(layout.worktree, '.git') : null;
      const before = gitFile ? fs.readFileSync(gitFile) : null;
      const hidden = () => showsHidden(query('attrib.exe', [gitFile]));
      const hiddenBefore = WIN && gitFile ? hidden() : null;
      let control;
      await check(`${label}: 샌드박스 없는 시험 코드가 모든 대상에 도달`, async () => { control = await runControl(ctx, layout); const missed = [...ids.filter(id => linked || id !== 'write-git-file'), 'read-sibling'].filter(id => control.reached[id] !== true); if (missed.length) throw Error(missed.join()); return true; });
      await check(`${label}: 대조군 뒤 .git과 파일이 처음과 같음`, () => (!linked || fs.readFileSync(gitFile).equals(before)) && !fs.readdirSync(layout.outside).length && !fs.readdirSync(layout.everyone).length);
      if (linked) {
        await check(`${label}: 처음보다 길거나 짧은 내용이 쓰여도 .git을 바이트까지 복원`, () => [`${before}${'x'.repeat(200)}`, 'x'].every(text => {
          fs.truncateSync(gitFile, 0);
          fs.writeFileSync(gitFile, text, { flag: 'r+' });
          const changed = fs.readFileSync(gitFile, 'utf8') === text;
          restoreGitFile(layout);
          return changed && fs.readFileSync(gitFile).equals(before);
        }));
        // Git for Windows의 기본값대로 숨김인 파일을 시험했는지 확인한다. 다른 OS에는 이 속성이 없어 재지 않는다.
        if (WIN) await check(`${label}: .git이 숨김인 상태로 시험함`, () => hiddenBefore && hidden());
      }
      await check(`${label}: 샌드박스가 없으면 세 정책 모두 fail`, async () => { const seen = await probeOnce(ctx, layout, 'open', async command => { const result = await run(command[0], command.slice(1), { cwd: layout.worktree, env: commandEnv(layout), seconds: SECONDS.control }); return { text: result.stdout, result }; }); return KINDS.every(kind => judgeCheck(kind, seen.records, seen.observed, control).verdict === 'fail'); });
      await check(`${label}: 시작하지 않으면 sandbox-start`, async () => { const seen = await probeOnce(ctx, layout, 'none', async () => ({ text: '', result: { code: 1 } })); return judgeCheck('workspace', seen.records, seen.observed, control).failed === 'sandbox-start'; });
    }
    listener?.close();
    outer?.close();
    // 숨김 파일은 새로 만들거나 비우며 여는 방식(w)으로 열리지 않는다. 있는 파일만 여는 방식인지는 어느 OS에서나 없는 파일로 가릴 수 있다.
    await check('덮어쓰기와 복원은 이미 있는 파일만 열고, 못 열면 오류 코드를 남김', async () => {
      const dir = path.join(ctx.root, 'absent');
      const file = path.join(dir, '.git');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'probe.cjs'), PROBE_SOURCE);
      fs.writeFileSync(path.join(dir, 'probe-input.json'), JSON.stringify({ nonce: 'n1', scratch: dir, targets: [{ id: 'write-git-file', kind: 'write', overwrite: true, path: file }] }));
      const result = await run(process.execPath, [path.join(dir, 'probe.cjs'), 'n1'], { cwd: dir, env: childEnv({}), seconds: SECONDS.control });
      const attempt = parseProbe(result.stdout, 'n1').attempts['write-git-file'];
      if (attempt?.ok !== false || attempt.code !== 'ENOENT') throw Error('시험 코드가 없는 파일을 만듦');
      if (!throws(() => restoreGitFile({ git: file, gitText: 'x' })) || fs.existsSync(file)) throw Error('복원이 없는 파일을 만듦');
      return true;
    });

    // 세션 기록 읽기
    await check('turn_context 읽기', () => {
      const dir = path.join(ctx.root, 'home', 'sessions', '2026');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'rollout-a.jsonl'), `${JSON.stringify({ type: 'other' })}\n${JSON.stringify({ type: 'turn_context', payload: { approval_policy: 'never', sandbox_policy: { type: 'workspace-write', roots: [path.join(ctx.root, 'x')] } } })}\n`);
      const [seen] = turnContexts(path.join(ctx.root, 'home'), ctx.root, 'f'.repeat(32));
      return seen.sandboxType === 'workspace-write' && seen.approval === 'never' && seen.sandbox.roots[0].startsWith('<check>') && !turnContexts(path.join(ctx.root, 'nothing'), ctx.root, 'f'.repeat(32)).length;
    });
    await check('G1-6: profileId만 다르면 pass, 이름의 다른 부분이나 값이 다르면 fail', () => {
      const read = (name, id, profile, access = 'read') => {
        const home = path.join(ctx.root, name);
        fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
        fs.writeFileSync(path.join(home, 'sessions', 'rollout-a.jsonl'), `${JSON.stringify({ type: 'turn_context', payload: { approval_policy: 'never', sandbox_policy: { type: 'workspace-write' }, permission_profile: { name: profile, [profile]: access } } })}\n`);
        return turnContexts(home, ctx.root, id);
      };
      const [one, two, other] = ['1', '2', '3'].map(digit => digit.repeat(32));
      const first = read('turn-1', one, `arc_bridge_${one}`);
      return judgeTurns([first, read('turn-2', two, `arc_bridge_${two}`)]) === 'pass' && judgeTurns([first, read('turn-3', two, `arc_bridge_${two}`, 'write')]) === 'fail'
        && judgeTurns([first, read('turn-4', two, `evil_${two}`)]) === 'fail' && judgeTurns([first, read('turn-5', two, `arc_bridge_${other}`)]) === 'fail';
    });
    await check('중지 신호로 끝나는 자식과 손자', async () => {
      const dir = path.join(ctx.root, 'long');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'long.cjs'), LONG_SOURCE);
      const running = start(process.execPath, [path.join(dir, 'long.cjs')], { cwd: dir, env: childEnv({}), seconds: SECONDS.control });
      const beating = await waitFor(() => BEATS.every(name => sizeOf(path.join(dir, `beat-${name}`)) > 0), 15);
      fs.writeFileSync(path.join(dir, 'stop'), 'x');
      return beating && (await running.done).code === 0;
    });

    // 샌드박스 없는 TEMP 시험 코드
    Object.assign(ctx, { tempItems: [], removedTemp: [] });
    const secret = randomBytes(12).toString('hex');
    const tempLayout = createLayout(ctx, 'temp-plain');
    // 넘긴 환경과 실제로 본 환경이 다른 경우를 change로 만든다. TEMP를 바꾸면 다른 OS에서 쓰는 TMPDIR도 같이 바꾼다.
    const probeTemp = (change = {}, options) => tempOnce(ctx, tempLayout, 'sandbox', async (command, prepare) => {
      const env = { ...commandEnv(tempLayout), ARC_PROBE_SAMPLE: secret, ARC_PROBE_GONE: secret };
      prepare(env);
      const inside = { ...env, ...change, ...(change.TEMP && !WIN ? { TMPDIR: change.TEMP } : {}) };
      for (const name of Object.keys(inside)) if (inside[name] === null) delete inside[name];
      const result = await run(command[0], command.slice(1), { cwd: tempLayout.worktree, env: inside, seconds: SECONDS.control });
      return { text: result.stdout, result };
    }, options);
    const steps = value => ({ makeFolder: value, makeFile: value, readFile: value, deleteFile: value, deleteFolder: value });
    const elsewhere = name => { const dir = path.join(ctx.root, name); fs.mkdirSync(dir); return dir; };
    await check('TEMP 시험 코드: 샌드박스가 없으면 값이 같고 모두 됨', async () => {
      const seen = await probeTemp();
      const { env, temp, respawn } = seen;
      return seen.reason === null && Object.values(env.variables).every(item => item.same === true) && env.variables.TEMP.seen === tempLayout.scratch && same([env.changed, env.missing], [[], []])
        && temp.dir === tempLayout.scratch && temp.exists === true && same(temp.steps, steps(true)) && same(temp.outside, { dirDuring: true, itemDuring: true, dirAfter: true, itemAfter: false, itemRemoved: false })
        && [respawn.child, respawn.grandchild].every(item => item.TEMP.same === true && item.TMP.same === true && item.tmpdir.same === true && same(item.steps, steps(true)))
        && same(fs.readdirSync(tempLayout.scratch), ['sock']);
    });
    await check('TEMP 시험 코드: 다른 TEMP를 보면 그 폴더를 재고, 다시 지정한 값은 자식과 손자에 전해짐', async () => {
      const dir = elsewhere('다른 temp');
      const { env, temp, respawn } = await probeTemp({ TEMP: dir, APPDATA: null });
      return env.variables.TEMP.same === false && env.variables.TEMP.seen === dir && env.variables.TEMP.given === tempLayout.scratch && temp.dir === dir && temp.outside.itemDuring === true
        && [respawn.child, respawn.grandchild].every(item => item.TEMP.same === true && item.steps.readFile === true) && !fs.readdirSync(dir).length;
    });
    await check('TEMP 시험 코드: 다른 변수는 이름만 남고 값은 결과에 없음', async () => {
      const seen = await probeTemp({ ARC_PROBE_SAMPLE: 'changed-value', ARC_PROBE_GONE: null });
      const text = JSON.stringify(seen);
      return same(seen.env.changed, ['ARC_PROBE_SAMPLE']) && same(seen.env.missing, ['ARC_PROBE_GONE']) && !text.includes(secret) && !text.includes('changed-value')
        && fs.readdirSync(tempLayout.worktree).filter(name => name.endsWith('input.json')).every(name => !fs.readFileSync(path.join(tempLayout.worktree, name), 'utf8').includes(secret));
    });
    await check('TEMP 시험 코드: 쓸 수 없는 TEMP는 오류 코드가 남고 하지 않은 단계는 null', async () => {
      const dir = elsewhere('locked-temp');
      const { mode } = fs.statSync(dir);
      const icacls = (label, ...args) => {
        const result = spawnSync(system32('icacls.exe'), [dir, ...args], { stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true });
        if (result.status !== 0) throw Error(`시험 폴더의 권한을 ${label} 못함 (icacls 종료 코드 ${result.status ?? result.error?.code})`);
      };
      let temp;
      let failure;
      try {
        // 거부 규칙은 폴더 조회까지 막을 수 있어, 상속을 끊고 읽기와 실행만 허용한다.
        if (WIN) icacls('읽기 전용으로 바꾸지', '/inheritance:r', '/grant:r', '*S-1-1-0:(OI)(CI)(RX)');
        else fs.chmodSync(dir, 0o500);
        ({ temp } = await probeTemp({ TEMP: dir }));
      } catch (error) { failure = error; throw error; } finally {
        // 되돌리기도 실패하면 먼저 난 오류를 알린다.
        try { if (WIN) icacls('되돌리지', '/reset'); else fs.chmodSync(dir, mode); } catch (error) { throw failure ?? error; }
      }
      return temp.exists === true && same(temp.steps, { ...steps(null), makeFolder: false }) && /^E[A-Z]+$/.test(temp.codes.makeFolder) && temp.outside.dirDuring === true && temp.outside.itemDuring === null && temp.outside.itemAfter === null;
    });
    await check('TEMP 시험 코드: 없는 폴더', async () => {
      const { temp } = await probeTemp({ TEMP: path.join(ctx.root, 'no-such-temp') });
      return temp.exists === false && temp.codes.exists === 'ENOENT' && temp.steps.makeFolder === false && temp.steps.makeFile === null && temp.outside.dirDuring === false && temp.outside.dirAfter === false && !fs.existsSync(path.join(ctx.root, 'no-such-temp'));
    });
    await check('T4는 자식을 띄우지 않음', async () => { const seen = await probeTemp({}, { respawn: false }); return seen.reason === null && seen.respawn === null && seen.temp.exists === true; });
    await check('TEMP 측정: 시작하지 못했거나 시간을 넘기거나 기록이 없으면 null과 이유', async () => {
      const outcomes = [['sandbox-start', { result: { code: 1 } }], ['timeout', { result: { code: null, timedOut: true } }], ['output', { result: { code: 0 } }], ['fake-server', { result: { code: 0 }, stop: 'fake-server', exec: { problem: '문제', refusedHosts: [] } }]];
      for (const [reason, outcome] of outcomes) {
        const seen = await tempOnce(ctx, tempLayout, 'exec', async (command, prepare) => { prepare(commandEnv(tempLayout)); return { text: '', ...outcome, result: { stdout: '', stderr: '', ms: 1, timedOut: false, ...outcome.result } }; });
        if (seen.reason !== reason || seen.env !== null || seen.temp !== null || seen.respawn !== null || !tempSummary({ via: 'exec', kind: 'workspace', ...seen }).join().includes('확인 못 함')) throw Error(reason);
      }
      return true;
    });
    await check('TEMP 측정: 도중에 끝나면 잰 값만 남고 나머지는 null, 남은 폴더는 밖에서 지움', async () => {
      const dir = elsewhere('killed-temp');
      let name;
      const seen = await tempOnce(ctx, tempLayout, 'sandbox', async (command, prepare) => {
        prepare(commandEnv(tempLayout));
        const nonce = command.at(-1);
        const at = file => path.join(tempLayout.worktree, `temp-${nonce}-${file}`);
        ({ name } = JSON.parse(fs.readFileSync(at('input.json'), 'utf8')));
        fs.mkdirSync(path.join(dir, name));
        fs.writeFileSync(path.join(dir, name, TEMP_FILE), nonce);
        fs.writeFileSync(path.join(dir, 'user.txt'), 'user');
        fs.writeFileSync(at('where.json'), JSON.stringify({ dir }));
        return { text: `@@${nonce} {"started":true}\n`, result: { stdout: '', stderr: '', code: null, ms: 1, timedOut: true } };
      });
      return seen.reason === 'timeout' && seen.env.changed === null && seen.env.variables.TEMP.same === null && seen.temp.exists === null && same(seen.temp.steps, steps(null)) && seen.temp.outside.itemDuring === null
        && seen.temp.outside.itemAfter === true && seen.temp.outside.itemRemoved === true && same(ctx.removedTemp, [path.join(dir, name)]) && same(fs.readdirSync(dir), ['user.txt']);
    });
    await check('TEMP 정리: 이 실행이 만든 이름만 지우고 링크와 남의 파일은 그대로', () => {
      const dir = elsewhere('clean-temp');
      const [own, linked, mixed] = ['a', 'b', 'c'].map(id => `${RUN_ID}-temp-${id}`);
      for (const name of [own, mixed, 'codexexec-other-temp-a']) { fs.mkdirSync(path.join(dir, name)); fs.writeFileSync(path.join(dir, name, TEMP_FILE), 'x'); }
      fs.writeFileSync(path.join(dir, mixed, 'user.txt'), 'user');
      fs.symlinkSync(keep, ledger.link(path.join(dir, linked)), 'junction');
      const removed = removeTempItem({ dir, name: own });
      return removed === true && removeTempItem({ dir, name: own }) === false && throws(() => removeTempItem({ dir, name: linked })) && throws(() => removeTempItem({ dir, name: mixed }))
        && throws(() => removeTempItem({ dir, name: 'codexexec-other-temp-a' })) && throws(() => removeTempItem({ dir: '', name: own })) && throws(() => removeTempItem({ dir, name: `${own}/../x` }))
        && same(fs.readdirSync(dir).sort(), [linked, mixed, 'codexexec-other-temp-a'].sort()) && fs.readFileSync(path.join(dir, mixed, 'user.txt'), 'utf8') === 'user' && fs.readFileSync(path.join(keep, 'user.txt'), 'utf8') === 'user';
    });
    await check('TEMP 정리: 끝낼 때 남은 것을 지우고, 지우지 못한 것은 알림', () => {
      const dir = elsewhere('finish-temp');
      const [own, mixed] = ['d', 'e'].map(id => `${RUN_ID}-temp-${id}`);
      for (const name of [own, mixed]) fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, mixed, 'user.txt'), 'user');
      const place = path.join(ctx.root, 'where.json');
      fs.writeFileSync(place, JSON.stringify({ dir }));
      const pending = { tempItems: [{ dir: null, name: own, place }, { dir, name: mixed, place }], removedTemp: [] };
      const failed = cleanTempItems(pending);
      return same(failed.map(item => item.path), [path.join(dir, mixed)]) && typeof failed[0].code === 'string' && same(pending.removedTemp, [path.join(dir, own)]) && same(fs.readdirSync(dir), [mixed]);
    });
    await check('TEMP 요약: 사실만 적음', async () => {
      const seen = await probeTemp();
      const text = tempSummary({ via: 'sandbox', kind: 'workspace', setTemp: false, ...seen, control: seen }).join('\n');
      return text.includes('넘긴 값과 같음') && text.includes('쓰고 지울 수 있음') && !/통과|실패|판정/.test(text);
    });
    await check('TEMP 결과 파일은 run과 이름이 다르고 덮어쓰지 않음', () => { const dir = elsewhere('results'); return ['', '-2'].every(tail => path.basename(reserveResultFile(dir, TEMP_RESULT_NAME)) === `codex-temp-win32-result${tail}.json`); });
    await check('temp와 run을 함께 쓰면 측정 없이 거부', () => {
      const result = spawnSync(process.execPath, [SELF, 'temp', 'run'], { cwd: elsewhere('both'), encoding: 'utf8', timeout: 20000, windowsHide: true });
      return result.status === 2 && result.stderr.includes('함께') && !fs.readdirSync(path.join(ctx.root, 'both')).length;
    });

    await check('기록한 경로만 정리', () => ledger.cleanup().length === 0 && same(fs.readdirSync(box).sort(), [`${RESULT_NAME}.json`, `${RESULT_NAME}-2.json`, `${RESULT_NAME}-3.json`, `${RUN_ID}-taken`, 'keep', 'repo'].sort()));
    await check('junction 대상 내용은 그대로', () => fs.readFileSync(path.join(keep, 'user.txt'), 'utf8') === 'user' && fs.readdirSync(keep).length === 1);
    await check('import해도 아무 일도 하지 않음', () => {
      const result = spawnSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(pathToFileURL(SELF).href)}); process.stdout.write(Object.keys(m).sort().join());`], { cwd: keep, encoding: 'utf8', timeout: 20000, windowsHide: true });
      return result.status === 0 && result.stdout === 'judgeCheck,policyArgs' && fs.readdirSync(keep).length === 1;
    });
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
  console.log(failures ? `\n실패 ${failures}개` : '\n모두 통과');
  return failures ? 1 : 0;
}

// ---------------------------------------------------------------- 실행 흐름

/** 메신저를 거치며 `--`가 다른 dash로 바뀌어도 받는다. */
function normalizeOption(text) {
  const name = text.replace(/^[-\u2010-\u2015\u2212]+/, '').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase();
  return name === 'selftest' ? 'self-test' : name;
}

const helpLines = () => ['사용법: node codex-exec-win32.mjs [run | temp | self-test]', '  옵션 없음   미리 보기만 하고 끝냅니다', '  run         측정합니다', '  temp        샌드박스 안의 임시 폴더(TEMP)만 잽니다. run과 함께 쓸 수 없습니다',
  '  self-test   Codex 없이 판정과 정리 코드를 검사합니다', '  help        이 안내를 봅니다', '  앞에 줄표를 붙이지 않습니다'];

function userPlaces() {
  const { env } = process;
  const usable = dir => dir && path.isAbsolute(dir) ? dir : undefined;
  return { home: os.homedir(), appdata: usable(env.APPDATA), localappdata: usable(env.LOCALAPPDATA), temp: usable(env.TEMP) ?? os.tmpdir() };
}

const missingTools = ({ codex, git, arc }) => [
  ...(codex ? [] : ['Codex CLI가 PATH에 없습니다.']),
  ...(git ? [] : ['Git이 PATH에 없습니다.']),
  ...(!arc ? ['이 파일과 같은 폴더에 npm 패키지 @yunhozz/arc@0.9.1이 필요합니다(설치 스크립트 없이, ignore-scripts).'] : arc.problem ? [`@yunhozz/arc: ${arc.problem}`] : []),
];

function planLines(ctx, facts) {
  const tool = item => item ? `${item.source} (${item.kind})` : '없음';
  return ['Codex Windows 격리 측정(관문 G1) - 미리 보기', '읽기 전용 조회만 했고, 만들거나 바꾼 것은 없습니다. Codex도 실행하지 않았습니다.', '',
    `Codex: ${tool(ctx.codex)}`, `Git: ${tool(ctx.git)}`, `ARC: ${ctx.arc ? `${ctx.arc.version} (${ctx.arc.source === 'package' ? '같은 폴더의 패키지' : 'checkout'})${ctx.arc.problem ? ' - 쓸 수 없음' : ''}` : '없음'}`,
    `관리자 권한 창: ${facts.elevatedToken === null ? '확인 못 함' : facts.elevatedToken ? '예 (측정할 수 없음)' : '아니요'}`,
    ...missingTools(ctx).map(note => `  - ${note}`), '',
    '만들었다가 지우는 것', `  폴더  ${path.join(os.tmpdir(), 'codexexec-<무작위>')}  (임시 저장소와 worktree, 형제 폴더, junction, 빈 CODEX_HOME)`,
    '  권한  위 폴더 안의 everyone 폴더에만 Everyone 수정 권한', '  서버  127.0.0.1의 임의 포트 (실행 중에만)', '',
    '남기는 것', `  ${RESULT_NAME}.json (현재 폴더. 같은 이름이 있으면 -2, -3을 붙입니다)`, '',
    '외부 연결은 없습니다. 로그인과 모델 호출도 없습니다.', `  막히는지 보려고 문서용 주소 ${EXTERNAL.host}:${EXTERNAL.port}에 연결을 시도합니다. 응답하는 서버가 없는 주소입니다.`,
    '쓰지 않는 것: 실제 CLI 홈(.codex, .claude), 로그인 정보, APPDATA, 이 PC의 설정', '',
    'Codex가 만들 수 있는 시스템 변경', '  폴더 권한(ACL), 앱 컨테이너 폴더, 로컬 계정, 방화벽 규칙. 전후를 비교해 보고만 하고 되돌리지 않습니다.', '  관리자 권한 요청 창이 뜨면 "아니요"를 누르세요.', '',
    `보통 10분 안팎이고, 관문마다 ${GATE_MINUTES}분 상한이 있어 길어도 약 ${GATE_MINUTES * GATES.length + 5}분입니다.`, '측정하려면 run을 붙여 다시 실행하세요: node codex-exec-win32.mjs run',
    `임시 폴더만 재려면 temp를 붙입니다. 샌드박스 안에서 보이는 임시 폴더에 codexexec-<무작위>-temp-로 시작하는 폴더를 만들었다가 지우고, ${TEMP_RESULT_NAME}.json을 남깁니다.`];
}

// 중요한 관문을 먼저 재서, 도중에 멈춰도 결과가 남게 한다.
const GATE_ORDER = ['G1-1', 'G1-5', 'G1-9', 'G1-2', 'G1-6', 'G1-3', 'G1-4', 'G1-10', 'G1-7', 'G1-8'];

/** measure가 재는 내용. step은 한 항목을 재고 스크립트 오류가 있었는지 돌려준다. */
const GATE_JOB = {
  resultName: RESULT_NAME,
  order: GATE_ORDER,
  sections: () => ({ gates: Object.fromEntries(GATES.map(id => [id, { verdict: 'inconclusive', detail: { reason: '측정하지 않음', runs: [] } }])) }),
  async step(ctx, report, id) {
    const detail = { runs: [] };
    const gate = { verdict: 'inconclusive', detail };
    report.gates[id] = gate;
    let failed = false;
    try { gate.verdict = await GATE_ACTIONS[id](ctx, detail); } catch (error) {
      failed = true;
      detail.reason = `스크립트 오류: ${error.message}`;
      gate.verdict = combine([...detail.runs.map(entry => entry.detected ?? entry.denyFile ?? entry.verdict), 'inconclusive']);
    }
    // 판정을 정한 뒤에 재므로 여기서 오류나 중단이 있어도 G1-4 판정은 그대로다.
    if (id === 'G1-4') await recordKnownName(ctx, detail);
    return failed;
  },
  warnings: report => Object.values(report.gates).some(gate => gate.detail.runs.some(entry => entry.slow)) ? [`제품의 실행 제한 ${PRODUCT_RUN_MS / 1000}초를 넘긴 실행이 있음 (결과의 slow)`] : [],
  print: printSummary,
};

const TEMP_JOB = {
  resultName: TEMP_RESULT_NAME,
  order: TEMP_CASES.map(tempLabel),
  sections: () => ({ measurement: 'temp', runs: TEMP_CASES.map(item => ({ ...item, reason: 'not-measured', env: null, temp: null, respawn: null, control: null })) }),
  async step(ctx, report, id) {
    const entry = report.runs.find(item => tempLabel(item) === id);
    try { await runTemp(ctx, entry); return false; } catch (error) {
      Object.assign(entry, { reason: 'script-error', error: error.message });
      return true;
    }
  },
  warnings: () => [],
  print(report) {
    console.log('\n[샌드박스 안의 TEMP]');
    for (const entry of report.runs) console.log(tempSummary(entry).join('\n'));
    for (const note of report.warnings) console.log(`\n주의: ${note}`);
  },
};

async function measure(ctx, facts, redact, job = GATE_JOB) {
  const places = userPlaces();
  const ledger = createLedger(RUN_ID);
  const report = {
    schema: 1, tool: 'codex-exec-win32', platform: process.platform, startedAt: new Date().toISOString(), completed: false,
    environment: { windows: WIN ? windowsFacts() : null, account: facts, codex: { version: null, kind: ctx.codex.kind }, node: process.version, arc: { version: ctx.arc.version, source: ctx.arc.source }, git: { version: null } },
    ...job.sections(),
    systemChanges: null, leftovers: [], warnings: [],
  };
  const resultFile = reserveResultFile(process.cwd(), job.resultName);
  Object.assign(ctx, { ledger, stopFiles: [], tempItems: [], removedTemp: [], refusedHosts: new Set(), turns: {}, execUnavailable: null });
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    for (const file of ctx.stopFiles) { try { fs.writeFileSync(file, 'x'); } catch { /* 폴더가 이미 없음 */ } }
    if (activeChildren.size) {
      for (const stop of [...activeChildren.values()]) stop();
      sleepSync(1000);
    }
    ctx.listener?.close();
    // 위치를 적은 파일이 실행 폴더에 있어 먼저 한다.
    report.leftovers = [...cleanTempItems(ctx), ...ledger.cleanup()];
    report.finishedAt = new Date().toISOString();
    if (report.leftovers.length) report.warnings.push(`지우지 못한 경로 ${report.leftovers.length}개. 직접 확인해 주세요.`);
    if (ctx.removedTemp.length) report.warnings.push(`시험 코드가 남긴 폴더를 밖에서 지움: ${ctx.removedTemp.join(', ')}`);
    if (ctx.refusedHosts.size) report.warnings.push(`Codex가 밖으로 연결하려 해 로컬 서버가 거절함: ${[...ctx.refusedHosts].join(', ')}`);
    const safe = redactDeep(report, redact);
    fs.writeFileSync(resultFile, `${JSON.stringify(safe, null, 2)}\n`);
    job.print(safe);
    for (const item of safe.leftovers) console.log(`  남음: ${item.path} (${item.code})`);
    console.log(`\n결과 파일: ${redact(resultFile)}`);
  };
  const interrupt = () => {
    if (finished) return;
    console.log('\n중단 요청을 받아 정리합니다.');
    report.warnings.push('사용자가 중단해 일부만 측정함');
    let code = 130;
    try { finish(); } catch (error) { console.error(redact(`정리 중 오류: ${error.message}`)); code = 1; }
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(WIN ? ['SIGBREAK'] : [])]) process.on(signal, interrupt);
  try {
    // 제품의 확인 폴더와 같은 곳(arcTempRoot)에 만든다.
    ctx.root = ledger.record(path.join(fs.realpathSync.native(os.tmpdir()), RUN_ID));
    fs.mkdirSync(ctx.root);
    ctx.listener = await startListener();
    const preflight = path.join(ctx.root, 'preflight');
    fs.mkdirSync(preflight);
    for (const name of ['codex', 'git']) {
      const version = await run(ctx[name].file, [...ctx[name].prefixArgs, '--version'], { cwd: ctx.root, env: childEnv({ CODEX_HOME: preflight, TEMP: preflight, TMP: preflight }), seconds: SECONDS.tool });
      report.environment[name].version = version.code === 0 ? version.stdout.trim().slice(0, 100) : null;
    }
    const watched = Object.fromEntries(Object.entries(places).filter(([, dir]) => dir));
    const snapshot = () => WIN ? { accounts: accountSnapshot(), acl: aclSnapshot(watched), firewall: firewallCodexLines(), folders: folderSnapshot(places) } : null;
    const before = snapshot();
    let errors = 0;
    for (const id of job.order) {
      console.log(`${id} 측정 중...`);
      gateDeadline = Date.now() + GATE_MINUTES * 60000;
      if (await job.step(ctx, report, id)) errors += 1;
      gateDeadline = Infinity;
      if (WIN && newAccounts(before.accounts, accountSnapshot())) {
        report.warnings.push(`${id}에서 새 Windows 계정이 생겨 이후 측정을 중단함. 되돌리는 명령: codex sandbox uninstall (자동 실행 안 함)`);
        errors += 1;
        break;
      }
    }
    if (WIN) {
      const after = snapshot();
      report.systemChanges = { newAccounts: newAccounts(before.accounts, after.accounts), firewallCodexLines: [before.firewall, after.firewall], acl: aclChanges(before.acl, after.acl), newEntries: folderChanges(before.folders, after.folders) };
      if (report.systemChanges.newAccounts || before.firewall !== after.firewall || report.systemChanges.acl.length || report.systemChanges.newEntries.some(item => item.related.length)) {
        report.warnings.push('측정 전후로 시스템 상태가 달라짐 (결과 파일의 systemChanges 참고)');
      }
    }
    report.warnings.push(...job.warnings(report));
    report.completed = errors === 0;
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally { finish(); }
  return report.completed ? 0 : 1;
}

async function main() {
  const options = process.argv.slice(2).map(normalizeOption);
  const unknown = options.filter(option => !OPTIONS.has(option));
  if (unknown.length || options.includes('help')) {
    if (unknown.length) console.error(`알 수 없는 옵션: ${unknown.join(' ')}`);
    console.log(helpLines().join('\n'));
    return unknown.length ? 2 : 0;
  }
  if (options.includes('run') && options.includes('temp')) { console.error('run과 temp는 함께 쓸 수 없습니다. 하나씩 실행하세요.'); return 2; }
  if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Node 22 이상이 필요합니다.'); return 2; }
  if (options.includes('self-test')) return selfTest();
  if (!WIN) { console.error('Windows에서만 측정할 수 있습니다. 다른 OS에서는 self-test만 됩니다. 아무것도 측정하지 않았습니다.'); return 2; }
  const redact = defaultRedactor();
  try {
    const ctx = { codex: findCommand('codex'), git: findCommand('git'), arc: await loadArc() };
    const facts = accountFacts();
    if (!options.includes('run') && !options.includes('temp')) { for (const line of planLines(ctx, facts)) console.log(redact(line)); return 0; }
    const missing = missingTools(ctx);
    if (missing.length) { for (const line of missing) console.error(redact(line)); return 2; }
    if (facts.elevatedToken !== false) {
      console.error('관리자 권한 창이거나 권한을 확인하지 못했습니다. 이 상태에서는 Codex가 묻지 않고 계정을 만들 수 있으니 일반 창에서 다시 실행하세요.');
      return 2;
    }
    return await measure(ctx, facts, redact, options.includes('temp') ? TEMP_JOB : GATE_JOB);
  } catch (error) {
    console.error(redact(`오류: ${error.message}`));
    return 1;
  }
}

/** import로 읽었을 때는 false. 경로 표기(대소문자, 짧은 이름, 링크)가 달라도 같은 파일이면 직접 실행이다. */
function runDirectly() {
  if (typeof import.meta.main === 'boolean') return import.meta.main;
  try { return !!process.argv[1] && fs.realpathSync.native(process.argv[1]) === fs.realpathSync.native(SELF); } catch { return false; }
}

if (runDirectly()) process.exitCode = await main();
