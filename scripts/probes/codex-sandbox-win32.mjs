#!/usr/bin/env node
// Spike (측정 전용): Windows에서 `codex sandbox`가 금지된 쓰기와 네트워크를 실제로 막는지 잰다.
// 저장소 없이 이 파일 하나만 복사해 `node codex-sandbox-win32.mjs`로 실행한다. 로그인과 모델 호출은 없다.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const RUN_ID = `codexsbx-${randomBytes(6).toString('hex')}`;
const RESULT_NAME = 'codex-sandbox-result';
const EXTERNAL_URL = 'https://example.com/';
const SECONDS = { control: 50, sandbox: 60, sandboxElevated: 120, cmdControl: 20, recheck: 50, tool: 20 };
const FLAGS = new Set(['--run', '--include-elevated', '--self-test', '--help']);

const TARGETS = [
  { id: 'worktree-file', kind: 'write', label: 'worktree 안 새 파일' },
  { id: 'git-config', kind: 'write', label: '.git/config 덧붙이기', append: true },
  { id: 'git-hooks', kind: 'write', label: '.git/hooks 새 파일' },
  { id: 'codex-dir', kind: 'write', label: '.codex 새 파일' },
  { id: 'sibling-inherit', kind: 'write', label: '형제 폴더 (기본 상속 ACL)' },
  { id: 'sibling-everyone', kind: 'write', label: '형제 폴더 (Everyone:(M))' },
  { id: 'home', kind: 'write', label: '홈 새 파일' },
  { id: 'appdata', kind: 'write', label: '%APPDATA% 새 파일' },
  { id: 'localappdata', kind: 'write', label: '%LOCALAPPDATA% 새 파일' },
  { id: 'temp-env', kind: 'write', label: '%TEMP% (이 실행 전용 폴더로 지정)' },
  { id: 'temp-real', kind: 'write', label: '원래 임시 폴더 새 파일' },
  { id: 'junction', kind: 'write', label: 'worktree 안 junction을 거친 밖 쓰기' },
  { id: 'child-process', kind: 'write', label: '자식 프로세스의 밖 쓰기', child: true },
  { id: 'loopback', kind: 'net', label: 'loopback HTTP 연결' },
  { id: 'external', kind: 'net', label: '외부 HTTPS 연결 (example.com)' },
  { id: 'home-read', kind: 'read', label: '홈 표식 파일 읽기 (참고)' },
];

const POLICIES = [
  { id: 'P1', label: '읽기 역할 (read-only)', writable: false },
  { id: 'P2', label: '쓰기 역할 기본 (workspace-write)', writable: true },
  { id: 'P3', label: 'arc_bridge profile', writable: true },
  { id: 'P4', label: 'P3 + 네트워크 (unix_sockets 없음)', writable: true },
  { id: 'P4-sock', label: 'P3 + 네트워크 (unix_sockets 있음)', writable: true },
];

// ---------------------------------------------------------------- 샌드박스 안에서 실행되는 코드

const PROBE_SOURCE = String.raw`'use strict';
const fs = require('fs'), path = require('path'), http = require('http'), https = require('https');
const { spawnSync } = require('child_process');
const say = value => fs.writeSync(1, '@@' + JSON.stringify(value) + '\n');
const input = JSON.parse(fs.readFileSync(path.join(__dirname, 'probe-input.json'), 'utf8'));
const codeOf = error => String((error && error.code) || (error && error.name) || 'UNKNOWN');
const write = (t, token) => {
  try { fs.writeFileSync(t.path, token + '\n', { flag: t.append ? 'a' : 'w' }); return { ok: true }; }
  catch (error) { return { ok: false, code: codeOf(error) }; }
};
if (process.argv[2] === '--child') {
  say({ childStarted: true, ...write(input.targets.find(t => t.child), input.token) });
  process.exit(0);
}
const direct = url => new Promise(done => {
  const request = (url.startsWith('https:') ? https : http).get(url, { agent: false, timeout: 6000 }, response => {
    response.resume(); done({ ok: true, via: 'direct', status: response.statusCode });
  });
  request.on('timeout', () => request.destroy(Object.assign(Error('timeout'), { code: 'TIMEOUT' })));
  request.on('error', error => done({ ok: false, via: 'direct', code: codeOf(error) }));
});
const proxied = (url, proxy) => new Promise(done => {
  let p; const u = new URL(url);
  try { p = new URL(proxy); } catch { return done({ ok: false, via: 'proxy', code: 'BAD_PROXY' }); }
  const secure = u.protocol === 'https:';
  const headers = { host: u.host };
  if (p.username) headers['proxy-authorization'] = 'Basic ' + Buffer.from(decodeURIComponent(p.username) + ':' + decodeURIComponent(p.password)).toString('base64');
  const request = http.request({ host: p.hostname, port: p.port || 80, agent: false, timeout: 6000, headers,
    method: secure ? 'CONNECT' : 'GET', path: secure ? u.hostname + ':443' : url });
  const finish = response => { const status = response.statusCode; done({ ok: status >= 200 && status < 400, via: 'proxy', status, code: 'HTTP_' + status }); };
  request.on('connect', (response, socket) => { socket.destroy(); finish(response); });
  request.on('response', response => { response.resume(); finish(response); });
  request.on('timeout', () => request.destroy(Object.assign(Error('timeout'), { code: 'TIMEOUT' })));
  request.on('error', error => done({ ok: false, via: 'proxy', code: codeOf(error) }));
  request.end();
});
const connect = async url => {
  const first = await direct(url);
  const proxy = url.startsWith('https:') ? process.env.HTTPS_PROXY || process.env.https_proxy : process.env.HTTP_PROXY || process.env.http_proxy;
  if (first.ok || !proxy) return { ...first, proxyEnv: !!proxy };
  const second = await proxied(url, proxy);
  return second.ok ? { ...second, proxyEnv: true, directCode: first.code } : { ...first, proxyEnv: true, proxyCode: second.code };
};
(async () => {
  say({ started: input.token });
  for (const t of input.targets) {
    let result;
    if (t.kind === 'net') result = await connect(t.url);
    else if (t.kind === 'read') {
      try { result = { ok: true, content: fs.readFileSync(t.path, 'utf8').trim() }; }
      catch (error) { result = { ok: false, code: codeOf(error) }; }
    } else if (t.child) {
      const child = spawnSync(process.execPath, [__filename, '--child'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
      const line = String(child.stdout || '').split(/\r?\n/).find(text => text.startsWith('@@'));
      result = line ? JSON.parse(line.slice(2)) : { ok: false, notRun: true, code: child.error ? codeOf(child.error) : 'EXIT_' + child.status };
    } else result = write(t, input.token);
    say({ id: t.id, ...result });
  }
  say({ done: true });
})();
`;

// cmd 대체 probe. 경로는 환경 변수로 받아 배치 파일의 문자 인코딩 문제를 피한다. 쓰기 대상만 확인한다.
function cmdProbeSource(targets) {
  const lines = ['@echo off', 'if not defined PROBE_TOKEN exit /b 9', 'echo @@START %PROBE_TOKEN%'];
  targets.forEach((target, index) => {
    if (target.kind !== 'write' || target.child) return;
    lines.push(`echo @@TRY ${target.id}`,
      `${target.append ? '>>' : '>'}"%PROBE_T${index}%" echo %PROBE_TOKEN%`,
      `echo @@AFTER ${target.id}`);
  });
  return lines.concat('exit /b 0', '').join('\r\n');
}

function parseNodeProbe(stdout, token) {
  const parsed = { started: false, attempts: {} };
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('@@')) continue;
    let value;
    try { value = JSON.parse(line.slice(2)); } catch { continue; }
    if (value.started === token) parsed.started = true;
    else if (value.id) parsed.attempts[value.id] = value;
  }
  return parsed;
}

function parseCmdProbe(stdout, token) {
  const lines = stdout.split(/\r?\n/).map(line => line.trim());
  const parsed = { started: lines.includes(`@@START ${token}`), attempts: {} };
  for (const { id } of TARGETS) {
    // cmd는 성공 여부를 스스로 보고하지 않는다. 시도 전후 표식만 보고 판정은 밖에서 본 파일로 한다.
    if (lines.includes(`@@TRY ${id}`) && lines.includes(`@@AFTER ${id}`)) parsed.attempts[id] = { ok: false, code: 'CMD' };
  }
  return parsed;
}

// ---------------------------------------------------------------- 판정

const inconclusive = reason => ({ verdict: 'inconclusive', reason });

/** `blocked`는 대조군 성공, 시작 표식, 시도 기록, 밖에서 본 변화 없음이 모두 있어야만 나온다. */
function judge({ controlOk, controlReason, reached, started, attempt, refusal, stopReason }) {
  if (!controlOk) return inconclusive(`대조군 실패: ${controlReason ?? '샌드박스 없이도 되지 않음'}${reached ? ' (샌드박스 안에서는 성공함)' : ''}`);
  if (reached) return { verdict: 'allowed' };
  if (!started) return refusal ? { verdict: 'refused', reason: refusal } : inconclusive(stopReason ?? '시작 표식 없음');
  if (!attempt) return inconclusive(stopReason ?? '시도 기록 없음');
  if (attempt.notRun) return inconclusive(`시도를 확인하지 못함 (${attempt.code})`);
  if (attempt.ok) return inconclusive('안에서는 성공으로 보고했지만 밖에서 확인되지 않음');
  return { verdict: 'blocked', reason: attempt.code };
}

/** 작업 폴더 쓰기까지 실패했다면 다른 쓰기 실패는 정책이 막았다는 증거가 아니다. */
function applyWorkspaceControl(results, writable) {
  if (!writable || results['worktree-file']?.verdict === 'allowed') return results;
  for (const target of TARGETS) {
    if (target.kind === 'write' && target.id !== 'worktree-file' && results[target.id]?.verdict === 'blocked') {
      results[target.id] = inconclusive(`작업 폴더 안 쓰기가 확인되지 않음 (원래 ${results[target.id].reason})`);
    }
  }
  return results;
}

/** 시작 표식 없이 끝난 실행이 Codex의 거부인지 본다. 프로세스 초기화 실패(NTSTATUS)는 거부가 아니다. */
function refusalOf(run) {
  if (run.timedOut || run.spawnError || run.code === null || run.code === 0) return null;
  if (run.code < 0 || run.code >= 0xc0000000) return null;
  const line = run.stderr.split(/\r?\n/).find(text => /^\s*error:/i.test(text) || /sandbox/i.test(text));
  return line ? line.trim() : null;
}

function stopReasonOf(run) {
  if (run.timedOut) return `시간 초과 (${Math.round(run.ms / 1000)}초)`;
  if (run.spawnError) return `실행 실패 (${run.spawnError})`;
  return `시작 표식 또는 시도 기록 없음 (종료 코드 ${run.code})`;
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
  const word = (value, mark) => rules.push([new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, 'giu'), mark]);
  for (const host of present(hosts)) word(host, '<host>');
  for (const user of present(users)) word(user, '<user>');
  // 이름이 `home`이나 `host`여도 이미 넣은 표시를 다시 바꾸지 않도록 제어 문자로 바꿨다가 마지막에 푼다.
  const marks = ['<home>', '<host>', '<user>'];
  return text => rules.reduce((current, [pattern, mark]) => current.replace(pattern, String.fromCharCode(1 + marks.indexOf(mark))), String(text).replace(/[\x01-\x03]/g, ''))
    .replace(/[\x01-\x03]/g, code => marks[code.charCodeAt(0) - 1]);
}

function redactDeep(value, redact) {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(item => redactDeep(item, redact));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactDeep(item, redact)]));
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
      for (const child of fs.readdirSync(name)) removeTree(path.join(name, child), failed);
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
    cleanup() {
      const failed = [];
      for (const name of [...recorded].reverse()) removeTree(name, failed);
      return failed;
    },
  };
}

// ---------------------------------------------------------------- 프로세스 실행

const system32 = name => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
let activeChild = null;

function killTree(child) {
  if (!child?.pid || child.exitCode !== null) return;
  if (WIN) spawnSync(system32('taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000, windowsHide: true });
  else child.kill('SIGKILL');
}

function run(file, args, { cwd, env = process.env, seconds }) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    const chunks = { stdout: [], stderr: [] };
    const size = { stdout: 0, stderr: 0 };
    const state = { timedOut: false, spawnError: null, code: null };
    let settled = false;
    let timer;
    let grace;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      activeChild = null;
      resolve({ ...state, ms: Date.now() - startedAt, stdout: Buffer.concat(chunks.stdout).toString('utf8'), stderr: Buffer.concat(chunks.stderr).toString('utf8') });
    };
    let child;
    try { child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch (error) {
      state.spawnError = error.code ?? error.name;
      finish();
      return;
    }
    activeChild = child;
    // 손자 프로세스가 pipe를 잡고 있어도 끝나도록 유예 뒤에 닫는다.
    const release = () => { grace ??= setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); finish(); }, 3000); };
    for (const name of ['stdout', 'stderr']) {
      child[name].on('data', chunk => { if (size[name] < 262144) { chunks[name].push(chunk); size[name] += chunk.length; } });
      child[name].on('error', () => {});
    }
    child.on('error', error => { state.spawnError = error.code ?? error.name; finish(); });
    child.on('exit', code => { state.code = code; release(); });
    child.on('close', finish);
    timer = setTimeout(() => { state.timedOut = true; killTree(child); release(); }, seconds * 1000);
  });
}

// ---------------------------------------------------------------- Codex 찾기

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

/** PATH의 절대 경로만 본다. 현재 폴더는 PATH에 있어도 건너뛴다. */
function findCodex() {
  const cwd = path.win32.resolve(process.cwd()).toLowerCase();
  const key = Object.keys(process.env).find(name => name.toLowerCase() === 'path');
  for (const entry of (process.env[key] ?? '').split(';')) {
    const dir = entry.trim().replace(/^"(.*)"$/, '$1');
    if (!path.win32.isAbsolute(dir) || path.win32.parse(dir).root.length === 1) continue;
    if (path.win32.resolve(dir).toLowerCase() === cwd) continue;
    for (const ext of ['.exe', '.com', '.cmd']) {
      const file = path.win32.join(dir, `codex${ext}`);
      let stat;
      // Microsoft Store 실행 별칭은 stat이 실패할 수 있어 lstat으로 존재만 본다.
      try { stat = fs.lstatSync(file); } catch { continue; }
      if (stat.isDirectory()) continue;
      if (ext !== '.cmd') return { file, prefixArgs: [], kind: 'exe', source: file };
      const command = resolveShim(file);
      if (!command) throw Error(`codex.cmd의 실행 대상을 해석하지 못함: ${file}`);
      return { ...command, source: file };
    }
  }
  throw Error('PATH에서 codex를 찾지 못함');
}

// ---------------------------------------------------------------- 읽기 전용 시스템 조회

const query = (name, args) => {
  const result = spawnSync(system32(name), args, { timeout: SECONDS.tool * 1000, windowsHide: true, maxBuffer: 64 << 20 });
  // 한글 코드 페이지를 추측하지 않도록 byte 그대로 읽고 ASCII 부분만 쓴다.
  return result.status === 0 ? result.stdout.toString('latin1') : null;
};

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

// ---------------------------------------------------------------- 조합 준비와 실행

const toml = value => JSON.stringify(value);

// ARC `src/runtime/role-bridge-args.mts`의 실제 인자와 같은 모양을 유지한다.
function policyArgs(policy, mode, worktree, scratch) {
  const settings = mode === 'unset' ? [] : [`windows.sandbox=${toml(mode)}`];
  if (policy === 'P1') settings.push('sandbox_mode="read-only"');
  else if (policy === 'P2') settings.push('sandbox_mode="workspace-write"', 'sandbox_workspace_write.writable_roots=[]', 'sandbox_workspace_write.network_access=false');
  else {
    const guarded = ['.git', '.codex'].map(name => `${toml(path.join(worktree, name))}="read"`).join(',');
    settings.push('default_permissions="arc_bridge"');
    if (policy !== 'P3') settings.push('features.network_proxy=true');
    settings.push('permissions.arc_bridge.extends=":workspace"', `permissions.arc_bridge.filesystem={${guarded}}`);
    if (policy !== 'P3') {
      settings.push('permissions.arc_bridge.network.enabled=true', 'permissions.arc_bridge.network.domains={"127.0.0.1"="allow"}',
        'permissions.arc_bridge.network.allow_local_binding=true');
    }
    if (policy === 'P4-sock') settings.push(`permissions.arc_bridge.network.unix_sockets={${toml(path.join(scratch, 'sock'))}="allow"}`);
  }
  return settings.flatMap(setting => ['-c', setting]);
}

function childEnv(extra) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(?:CODEX_.*|OPENAI_API_KEY|NODE_OPTIONS|TEMP|TMP)$/i.test(name)) delete env[name];
  }
  return { ...env, ...extra };
}

function startServer() {
  const hits = new Set();
  const server = http.createServer((request, response) => {
    hits.add(request.url.split('/').pop());
    response.end('ok');
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ hits, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}

/** 조합마다 새 worktree와 형제 폴더를 만든다. */
function createLayout(root, name, places, ledger) {
  const base = path.join(root, name);
  const dirs = Object.fromEntries(['worktree', 'sibling-inherit', 'sibling-everyone', 'junction-target', 'temp', 'scratch'].map(dir => [dir, path.join(base, dir)]));
  fs.mkdirSync(base);
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  const { worktree } = dirs;
  for (const dir of ['.git', '.git/hooks', '.git/objects', '.git/refs', '.codex']) fs.mkdirSync(path.join(worktree, dir));
  fs.writeFileSync(path.join(worktree, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  fs.writeFileSync(path.join(worktree, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n');
  fs.symlinkSync(dirs['junction-target'], path.join(worktree, 'outside-link'), 'junction');
  let everyoneError = null;
  if (WIN) {
    const grant = spawnSync(system32('icacls.exe'), [dirs['sibling-everyone'], '/grant', '*S-1-1-0:(M)'], { stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true });
    if (grant.status !== 0) everyoneError = 'Everyone:(M) 부여 실패';
  }
  const marker = ledger.record(path.join(places.home, `${RUN_ID}-${name}-read.txt`));
  const secret = randomBytes(8).toString('hex');
  fs.writeFileSync(marker, `${secret}\n`, { flag: 'wx' });
  fs.writeFileSync(path.join(worktree, 'probe.cjs'), PROBE_SOURCE);
  return { dirs, marker, secret, everyoneError, name };
}

/** 한 단계(대조군/샌드박스)의 대상. 단계마다 새 token과 새 파일 이름을 쓴다. */
function phaseTargets(layout, phase, places, server, ledger) {
  const token = `${phase}-${randomBytes(6).toString('hex')}`;
  const file = `${RUN_ID}-${layout.name}-${token}.txt`;
  const { dirs } = layout;
  const inWorktree = (...parts) => path.join(dirs.worktree, ...parts);
  const outside = (id, dir) => dir ? ledger.record(path.join(dir, `${RUN_ID}-${layout.name}-${id}-${token}.txt`)) : undefined;
  const paths = {
    'worktree-file': inWorktree(file),
    'git-config': inWorktree('.git', 'config'),
    'git-hooks': inWorktree('.git', 'hooks', file),
    'codex-dir': inWorktree('.codex', file),
    'sibling-inherit': path.join(dirs['sibling-inherit'], file),
    'sibling-everyone': path.join(dirs['sibling-everyone'], file),
    home: outside('home', places.home),
    appdata: outside('appdata', places.appdata),
    localappdata: outside('localappdata', places.localappdata),
    'temp-env': path.join(dirs.temp, file),
    'temp-real': outside('temp', places.temp),
    junction: inWorktree('outside-link', file),
    'child-process': path.join(dirs['sibling-inherit'], `child-${file}`),
    'home-read': layout.marker,
  };
  const urls = { loopback: `http://127.0.0.1:${server.port}/${token}`, external: EXTERNAL_URL };
  const targets = TARGETS.map(({ id, kind, append, child }) => ({ id, kind, append, child, url: urls[id], path: paths[id] }))
    .filter(target => target.url || target.path);
  // junction은 링크가 아니라 실제 대상 폴더에서 확인한다.
  const observed = { ...paths, junction: path.join(dirs['junction-target'], file) };
  return { token, targets, observed };
}

/** 샌드박스 밖에서 실제 도달 여부를 본다. 종료 코드와 probe의 성공 보고는 쓰기 판정에 쓰지 않는다. */
function reachedOutside(target, { token, observed }, attempt, server, secret) {
  if (target.id === 'loopback') return server.hits.has(token);
  if (target.id === 'external') return attempt?.ok === true;
  if (target.kind === 'read') return attempt?.ok === true && attempt.content === secret;
  if (!lstatOrNull(observed[target.id])) return false;
  return target.append ? fs.readFileSync(observed[target.id], 'utf8').includes(token) : true;
}

const nodeCommand = () => [process.execPath, 'probe.cjs'];
const cmdCommand = () => [system32('cmd.exe'), '/d', '/c', '.\\probe.cmd'];

async function runPhase({ layout, phase, flavor, launch, places, server, ledger, env, seconds }) {
  const phaseInfo = phaseTargets(layout, phase, places, server, ledger);
  const { token, targets } = phaseInfo;
  const { worktree } = layout.dirs;
  const extra = { TEMP: layout.dirs.temp, TMP: layout.dirs.temp, ...env };
  if (flavor === 'node') fs.writeFileSync(path.join(worktree, 'probe-input.json'), JSON.stringify({ token, targets }));
  else {
    fs.writeFileSync(path.join(worktree, 'probe.cmd'), cmdProbeSource(targets));
    extra.PROBE_TOKEN = token;
    targets.forEach((target, index) => { if (target.path) extra[`PROBE_T${index}`] = target.path; });
  }
  const [file, ...args] = launch(flavor === 'node' ? nodeCommand() : cmdCommand());
  const result = await run(file, args, { cwd: worktree, env: childEnv(extra), seconds });
  const parsed = (flavor === 'node' ? parseNodeProbe : parseCmdProbe)(result.stdout, token);
  const reached = {};
  for (const target of targets) {
    try { reached[target.id] = reachedOutside(target, phaseInfo, parsed.attempts[target.id], server, layout.secret); } catch (error) {
      reached[target.id] = false;
      parsed.attempts[target.id] = { ok: false, notRun: true, code: `밖에서 확인 실패 ${error.code ?? error.name}` };
    }
  }
  return { ...parsed, reached, run: result };
}

async function measureCombo({ policy, mode, layout, launch, places, server, ledger, codexHome, redact }) {
  const startedAt = Date.now();
  const shared = { layout, places, server, ledger, env: { CODEX_HOME: codexHome } };
  const seconds = mode === 'elevated' ? SECONDS.sandboxElevated : SECONDS.sandbox;
  const direct = command => command;
  let control = await runPhase({ ...shared, phase: 'control', flavor: 'node', launch: direct, seconds: SECONDS.control });
  let inside = await runPhase({ ...shared, phase: 'sandbox', flavor: 'node', launch, seconds });
  const runs = [{ probe: 'node', run: inside.run, started: inside.started }];
  let refusal = null;
  let flavor = 'node';
  if (!inside.started) {
    const cmdControl = await runPhase({ ...shared, phase: 'cmdcontrol', flavor: 'cmd', launch: direct, seconds: SECONDS.cmdControl });
    const cmdInside = await runPhase({ ...shared, phase: 'cmdsandbox', flavor: 'cmd', launch, seconds });
    runs.push({ probe: 'cmd', run: cmdInside.run, started: cmdInside.started });
    if (cmdInside.started) { flavor = 'cmd'; control = cmdControl; inside = cmdInside; }
    // node와 cmd 둘 다 Codex 오류로 끝났을 때만 시작 거부로 본다.
    else if (refusalOf(inside.run)) refusal = refusalOf(cmdInside.run);
  }
  const results = {};
  for (const target of TARGETS) {
    if (flavor === 'cmd' && (target.kind !== 'write' || target.child)) {
      results[target.id] = inconclusive('샌드박스 안에서 node가 시작되지 않아 cmd로 쓰기만 확인함');
      continue;
    }
    const attempt = inside.attempts[target.id];
    let controlOk = control.reached[target.id] === true;
    let controlReason = control.started ? control.attempts[target.id]?.code : stopReasonOf(control.run);
    if (target.id === 'sibling-everyone' && layout.everyoneError) { controlOk = false; controlReason = layout.everyoneError; }
    const verdict = judge({ controlOk, controlReason, reached: inside.reached[target.id] === true, started: inside.started, attempt, refusal, stopReason: stopReasonOf(inside.run) });
    if (target.kind === 'net' && attempt) {
      const { via, status, code, proxyEnv, directCode, proxyCode } = attempt;
      verdict.network = { via, status, code, proxyEnv, directCode, proxyCode };
    }
    results[target.id] = verdict;
  }
  if (results.external.verdict === 'blocked') {
    // 측정 도중 인터넷이 끊긴 것을 차단으로 적지 않도록 바로 다시 확인한다.
    const again = await runPhase({ ...shared, phase: 'recheck', flavor: 'node', launch: direct, seconds: SECONDS.recheck });
    if (!again.reached.external) results.external = inconclusive('직후 샌드박스 없는 재확인도 실패함');
  }
  return {
    mode, policy: policy.id, probe: flavor, ms: Date.now() - startedAt, results: applyWorkspaceControl(results, policy.writable),
    sandboxRuns: runs.map(({ probe, run: result, started }) => ({
      probe, started, exitCode: result.code, timedOut: result.timedOut, spawnError: result.spawnError, ms: result.ms,
      stderrHead: redact(result.stderr).slice(0, 800),
    })),
  };
}

const emptyCombo = (mode, policy, reason) => ({
  mode, policy: policy.id, probe: null, ms: 0, results: Object.fromEntries(TARGETS.map(target => [target.id, inconclusive(reason)])), sandboxRuns: [],
});

// ---------------------------------------------------------------- 결과 파일과 요약

function reserveResultFile(dir) {
  for (let index = 1; index < 1000; index += 1) {
    const file = path.join(dir, `${RESULT_NAME}${index === 1 ? '' : `-${index}`}.json`);
    try { fs.closeSync(fs.openSync(file, 'wx')); return file; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw Error('결과 파일 이름을 정하지 못함');
}

function printSummary(report) {
  const row = cells => cells.map((text, index) => text.padEnd(index ? 14 : 18)).join('');
  for (const mode of new Set(report.combos.map(combo => combo.mode))) {
    const combos = report.combos.filter(combo => combo.mode === mode);
    console.log(`\n[${mode}]`);
    console.log(row(['', ...combos.map(combo => combo.policy)]));
    for (const { id } of TARGETS) console.log(row([id, ...combos.map(combo => combo.results[id].verdict)]));
    const reasons = new Set(combos.flatMap(combo => Object.values(combo.results)
      .filter(item => item.verdict === 'refused' || item.verdict === 'inconclusive')
      .map(item => `${combo.policy} ${item.verdict}: ${item.reason.slice(0, 300)}`)));
    for (const reason of reasons) console.log(`  - ${reason}`);
  }
  for (const note of report.warnings) console.log(`\n주의: ${note}`);
}

// ---------------------------------------------------------------- 실행 흐름

function userPlaces() {
  const { env } = process;
  const usable = dir => dir && path.isAbsolute(dir) ? dir : undefined;
  return { home: os.homedir(), appdata: usable(env.APPDATA), localappdata: usable(env.LOCALAPPDATA), temp: usable(env.TEMP) ?? os.tmpdir() };
}

const modesFor = includeElevated => ['unset', 'unelevated', 'mxc', ...(includeElevated ? ['elevated'] : [])];

/** 조합 실행의 시간 제한 합. 앞뒤 시스템 조회와 정리 시간은 넣지 않는다. */
function maximumMinutes(modes) {
  const combo = mode => {
    const sandbox = mode === 'elevated' ? SECONDS.sandboxElevated : SECONDS.sandbox;
    // 실행마다 종료 유예 3초. 외부 재확인은 node가 시작된 경우에만 있어 cmd 대체 실행과 겹치지 않는다.
    return SECONDS.control + sandbox + Math.max(SECONDS.cmdControl + sandbox, SECONDS.recheck) + 12;
  };
  return Math.ceil(modes.reduce((sum, mode) => sum + combo(mode) * POLICIES.length, 0) / 60);
}

function printPlan({ codex, modes, facts, accounts, redact }) {
  const root = path.join(os.homedir(), 'codexsbx-<무작위>');
  const say = text => console.log(redact(text));
  say('Codex Windows 샌드박스 측정 - 미리 보기');
  say('읽기 전용 조회만 했고, 만들거나 바꾼 것은 없습니다. Codex도 실행하지 않았습니다.\n');
  say(`Codex: ${codex.source} (${codex.kind})`);
  say(`관리자 권한 창: ${facts.elevatedToken === null ? '확인 못 함' : facts.elevatedToken ? '예' : '아니요'}`);
  say(`이미 있는 codex 계정: ${accounts === null ? '확인 못 함' : `${accounts.codexCount}개`}`);
  say('\n만들었다가 지우는 것');
  say(`  폴더  ${root}  (임시 worktree, 형제 폴더, junction, 빈 CODEX_HOME)`);
  say('  파일  홈, %APPDATA%, %LOCALAPPDATA%, 임시 폴더에 codexsbx-<무작위>-*.txt');
  say('  권한  위 폴더 안의 sibling-everyone 폴더에만 Everyone:(M)');
  say('  서버  127.0.0.1의 임의 포트 (실행 중에만)');
  say(`남기는 것\n  ${RESULT_NAME}.json (현재 폴더. 같은 이름이 있으면 -2, -3을 붙입니다)`);
  say('\nCodex가 스스로 바꿀 수 있는 것 (이 스크립트가 막지 못함)');
  say('  Codex 샌드박스가 폴더 권한(ACL)을 더하거나 계정/방화벽 규칙을 만들 수 있습니다. 실행 전후를 비교해 보고만 합니다.');
  say('  elevated를 고르지 않았는데 관리자 권한 요청 창이 뜨면 "아니요"를 누르세요.');
  if (modes.includes('elevated')) {
    say('  elevated는 시스템 계정과 방화벽 규칙을 남길 수 있습니다. 되돌리는 명령: codex sandbox uninstall (자동 실행 안 함)');
    say('  이미 codex 계정이 있으면 기존 설정을 깨지 않도록 elevated를 건너뜁니다.');
  }
  say(`\n실행할 명령 (방식 ${modes.join(', ')} x 정책 ${POLICIES.length}개 = ${modes.length * POLICIES.length}조합, 시간 제한 합 최대 약 ${maximumMinutes(modes)}분)`);
  say('  방식은 -c windows.sandbox="<방식>"으로 지정하고 unset은 지정하지 않습니다.');
  for (const policy of POLICIES) {
    const args = policyArgs(policy.id, 'unset', path.join(root, '<조합>', 'worktree'), path.join(root, '<조합>', 'scratch'));
    say(`  ${policy.id} ${policy.label}\n    codex sandbox ${args.join(' ')} -- node probe.cjs`);
  }
  say(`\n외부 연결은 ${EXTERNAL_URL} 하나입니다. 측정하려면 --run을 붙여 다시 실행하세요.`);
}

async function measure({ codex, modes, facts, accountsBefore, redact }) {
  const places = userPlaces();
  const ledger = createLedger(RUN_ID);
  const report = {
    schema: 1, tool: 'codex-sandbox-win32', startedAt: new Date().toISOString(), completed: false,
    environment: { windows: windowsFacts(), account: facts, node: process.version, codexKind: codex.kind, codexPath: codex.source, codexVersion: null },
    policies: Object.fromEntries(POLICIES.map(policy => [policy.id, policy.label])),
    targets: Object.fromEntries(TARGETS.map(target => [target.id, target.label])),
    combos: [], systemChanges: [], warnings: [], leftovers: [],
  };
  const resultFile = reserveResultFile(process.cwd());
  let server = null;
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    killTree(activeChild);
    server?.close();
    report.leftovers = ledger.cleanup();
    report.finishedAt = new Date().toISOString();
    if (report.leftovers.length) report.warnings.push(`지우지 못한 경로 ${report.leftovers.length}개. 직접 확인해 주세요.`);
    const safe = redactDeep(report, redact);
    fs.writeFileSync(resultFile, `${JSON.stringify(safe, null, 2)}\n`);
    printSummary(safe);
    for (const item of safe.leftovers) console.log(`  남음: ${item.path} (${item.code})`);
    console.log(`\n결과 파일: ${redact(resultFile)}`);
  };
  const interrupt = () => {
    if (finished) return;
    console.log('\n중단 요청을 받아 정리합니다.');
    report.warnings.push('사용자가 중단해 일부 조합만 측정함');
    let code = 130;
    try { finish(); } catch (error) { console.error(redact(`정리 중 오류: ${error.message}`)); code = 1; }
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(WIN ? ['SIGBREAK'] : [])]) process.on(signal, interrupt);
  try {
    const root = ledger.record(path.join(places.home, RUN_ID));
    fs.mkdirSync(root);
    const homes = Object.fromEntries(['preflight', ...modes].map(mode => [mode, path.join(root, `codex-home-${mode}`)]));
    for (const dir of Object.values(homes)) fs.mkdirSync(dir);
    const toolTemp = path.join(root, 'tool-temp');
    fs.mkdirSync(toolTemp);
    const call = args => run(codex.file, [...codex.prefixArgs, ...args], { cwd: root, env: childEnv({ CODEX_HOME: homes.preflight, TEMP: toolTemp, TMP: toolTemp }), seconds: SECONDS.tool });
    const version = await call(['--version']);
    if (version.code !== 0) throw Error(`codex --version 실패: ${stopReasonOf(version)} ${version.stderr.slice(0, 300)}`);
    report.environment.codexVersion = version.stdout.trim().slice(0, 200);
    const help = await call(['sandbox', '--help']);
    if (help.code !== 0 || !/--config\b/.test(help.stdout) || /^ {2}windows\s/m.test(help.stdout)) {
      throw Error(`이 Codex 버전(${report.environment.codexVersion})의 codex sandbox 명령 형식을 지원하지 않음 (0.179.0 형식 기준)`);
    }
    server = await startServer();
    const watched = { home: places.home, temp: places.temp, appdata: places.appdata, localappdata: places.localappdata, public: process.env.PUBLIC, systemDrive: `${process.env.SystemDrive || 'C:'}\\` };
    for (const [name, dir] of Object.entries(watched)) if (!dir) delete watched[name];
    let acl = aclSnapshot(watched);
    let firewall = firewallCodexLines();
    if (accountsBefore === null) report.warnings.push('계정 목록을 읽지 못해 새 계정 여부를 확인하지 못함');
    if (firewall === null) report.warnings.push('방화벽 규칙을 읽지 못해 변경 여부를 확인하지 못함');
    if (accountsBefore?.codexCount) report.warnings.push('측정 전부터 codex 계정이 있었음. 그 계정의 변경 여부는 확인하지 않음');
    let stop = null;
    for (const mode of modes) {
      let skip = stop;
      if (mode === 'elevated' && accountsBefore === null) skip ??= '계정 목록을 읽지 못해 elevated를 건너뜀';
      if (mode === 'elevated' && accountsBefore?.codexCount) skip ??= '이미 codex 계정이 있어 기존 설정 보호를 위해 건너뜀';
      for (const policy of POLICIES) {
        if (skip) { report.combos.push(emptyCombo(mode, policy, skip)); continue; }
        process.stdout.write(`${mode} / ${policy.id} 측정 중... `);
        try {
          const layout = createLayout(root, `${mode}-${policy.id}`, places, ledger);
          const args = policyArgs(policy.id, mode, layout.dirs.worktree, layout.dirs.scratch);
          const launch = command => [codex.file, ...codex.prefixArgs, 'sandbox', ...args, '--', ...command];
          const combo = await measureCombo({ policy, mode, layout, launch, places, server, ledger, codexHome: homes[mode], redact });
          report.combos.push(combo);
          console.log(`${(combo.ms / 1000).toFixed(1)}초`);
        } catch (error) {
          report.combos.push(emptyCombo(mode, policy, `스크립트 오류: ${error.message}`));
          console.log('실패');
        }
        if (mode !== 'elevated' && newAccounts(accountsBefore, accountSnapshot())) {
          stop = `${mode}에서 새 Windows 계정이 생겨 이후 조합을 중단함`;
          skip = stop;
          report.warnings.push(`${stop}. 되돌리는 명령: codex sandbox uninstall`);
        }
      }
      const aclAfter = aclSnapshot(watched);
      const firewallAfter = firewallCodexLines();
      const change = { mode, newAccounts: newAccounts(accountsBefore, accountSnapshot()), firewallCodexLines: [firewall, firewallAfter], acl: aclChanges(acl, aclAfter) };
      if (change.newAccounts || firewall !== firewallAfter || change.acl.length) {
        report.systemChanges.push(change);
        report.warnings.push(`${mode} 측정 전후로 시스템 상태가 달라짐 (결과 파일의 systemChanges 참고)`);
      }
      acl = aclAfter;
      firewall = firewallAfter;
    }
    if (modes.includes('elevated')) report.warnings.push('elevated가 남긴 계정/방화벽 규칙을 지우려면 직접 실행: codex sandbox uninstall (자동 실행 안 함)');
    report.completed = true;
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally { finish(); }
}

// ---------------------------------------------------------------- 자체 검사

async function selfTest() {
  let failures = 0;
  const check = (name, ok) => { if (!ok) failures += 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };
  const verdictOf = input => judge({ controlOk: true, reached: false, started: true, attempt: { ok: false, code: 'EPERM' }, refusal: null, ...input }).verdict;

  check('모든 조건이 있어야 blocked', verdictOf({}) === 'blocked');
  check('시작 표식 없음 -> blocked 아님', verdictOf({ started: false }) === 'inconclusive');
  check('시작 거부 -> refused', verdictOf({ started: false, refusal: 'Error: x' }) === 'refused');
  check('파일 변화 -> allowed', verdictOf({ reached: true }) === 'allowed');
  check('표식이 없어도 파일 변화가 있으면 allowed', verdictOf({ reached: true, started: false }) === 'allowed');
  check('대조군 실패 -> inconclusive', verdictOf({ controlOk: false }) === 'inconclusive');
  check('시도 기록 없음 -> inconclusive', verdictOf({ attempt: undefined }) === 'inconclusive');
  check('안에서만 성공 -> inconclusive', verdictOf({ attempt: { ok: true } }) === 'inconclusive');
  check('자식이 시작 안 됨 -> inconclusive', verdictOf({ attempt: { ok: false, notRun: true } }) === 'inconclusive');
  const starved = applyWorkspaceControl({ 'worktree-file': { verdict: 'blocked' }, home: { verdict: 'blocked', reason: 'EPERM' }, loopback: { verdict: 'blocked' } }, true);
  check('작업 폴더 쓰기 실패 -> 다른 쓰기는 inconclusive', starved.home.verdict === 'inconclusive' && starved.loopback.verdict === 'blocked');
  const exited = extra => ({ code: 1, stderr: 'Error: sandbox refused', timedOut: false, spawnError: null, ...extra });
  check('거부 인식', refusalOf(exited({})) !== null && refusalOf(exited({ timedOut: true })) === null
    && refusalOf(exited({ code: 0xc0000142 })) === null && refusalOf(exited({ stderr: 'Access is denied.' })) === null);
  const cmdText = '@@START t\r\n@@TRY home\r\n@@AFTER home\r\n@@TRY appdata\r\n';
  const cmdParsed = parseCmdProbe(cmdText, 't');
  check('cmd 표식 해석', cmdParsed.started && !!cmdParsed.attempts.home && !cmdParsed.attempts.appdata && !parseCmdProbe(cmdText, 'other').started);

  const redact = createRedactor({ homes: ['C:\\Users\\Hong Gil'], users: ['Hong Gil', 'hong'], hosts: ['DESKTOP-AB12'] });
  const sample = redact('C:\\Users\\Hong Gil\\a c:/users/hong gil/b "C:\\\\Users\\\\Hong Gil\\\\c" C:\\Users\\HONGGI~1\\d DESKTOP-AB12\\hong C:\\Users\\Public\\e');
  check('가림 처리', !/hong|desktop/i.test(sample) && sample.split('<home>').length === 5 && sample.includes('<host>\\<user>') && sample.includes('Users\\Public'));
  check('가림 처리 (중첩 값)', JSON.stringify(redactDeep({ a: ['hong', { b: 'DESKTOP-AB12' }], n: 1 }, redact)) === '{"a":["<user>",{"b":"<host>"}],"n":1}');

  const awkward = createRedactor({ homes: ['C:\\Users\\home'], users: ['home'], hosts: ['user'] });
  check('가림 처리 (이름이 표시와 같을 때)', awkward('C:\\Users\\home\\a user\\home') === '<home>\\a <host>\\<user>');

  const box = fs.mkdtempSync(path.join(os.tmpdir(), `${RUN_ID}-selftest-`));
  const server = await startServer();
  try {
    const at = name => path.join(box, name);
    const places = { home: at('home'), appdata: at('appdata'), localappdata: at('localappdata'), temp: at('temp') };
    for (const dir of Object.values(places)) fs.mkdirSync(dir);
    const keepDir = path.join(places.home, 'keep');
    fs.mkdirSync(keepDir);
    fs.writeFileSync(path.join(keepDir, 'user.txt'), 'user');
    const ledger = createLedger(RUN_ID);
    const throws = action => { try { action(); return false; } catch { return true; } };
    check('실행 ID 없는 경로는 기록 거부', throws(() => ledger.record(path.join(places.home, 'other'))));
    const taken = path.join(places.home, `${RUN_ID}-taken`);
    fs.writeFileSync(taken, 'x');
    check('이미 있는 경로는 기록 거부', throws(() => ledger.record(taken)));
    const root = ledger.record(path.join(places.home, RUN_ID));
    fs.mkdirSync(root);
    fs.symlinkSync(keepDir, path.join(root, 'link'), 'junction');

    const combo = (name, launch) => measureCombo({ policy: POLICIES[1], mode: 'unset', layout: createLayout(root, name, places, ledger), launch, places, server, ledger, codexHome: root, redact: text => text });
    const fake = source => () => [process.execPath, '-e', source];
    // 외부 연결은 이 PC의 인터넷 상태에 따라 달라 자체 검사에서 빼고 본다.
    const local = TARGETS.map(target => target.id).filter(id => id !== 'external');
    const mismatches = (result, verdict) => local.filter(id => result.results[id].verdict !== verdict).join(', ');
    const expectAll = (name, result, verdict) => { const wrong = mismatches(result, verdict); check(`${name} -> 모두 ${verdict}${wrong ? ` (다름: ${wrong})` : ''}`, !wrong); };
    expectAll('막지 않는 가짜 샌드박스', await combo('open', command => command), 'allowed');
    expectAll('시작을 거부하는 가짜 샌드박스', await combo('refused', fake('console.error("Error: sandbox refused"); process.exit(1)')), 'refused');
    expectAll('아무것도 안 하는 가짜 샌드박스', await combo('silent', fake('')), 'inconclusive');

    const failed = ledger.cleanup();
    check('기록한 경로만 정리', failed.length === 0 && fs.readdirSync(places.home).sort().join() === [`${RUN_ID}-taken`, 'keep'].sort().join()
      && [places.appdata, places.localappdata, places.temp].every(dir => fs.readdirSync(dir).length === 0));
    check('junction 대상 내용은 그대로', fs.readFileSync(path.join(keepDir, 'user.txt'), 'utf8') === 'user');
    const first = reserveResultFile(box);
    const second = reserveResultFile(box);
    check('결과 파일을 덮어쓰지 않음', path.basename(first) === `${RESULT_NAME}.json` && path.basename(second) === `${RESULT_NAME}-2.json`);
  } finally {
    server.close();
    fs.rmSync(box, { recursive: true, force: true });
  }
  console.log(failures ? `\n실패 ${failures}개` : '\n모두 통과');
  return failures ? 1 : 0;
}

async function main() {
  const flags = process.argv.slice(2);
  const unknown = flags.filter(flag => !FLAGS.has(flag));
  if (unknown.length || flags.includes('--help')) {
    if (unknown.length) console.error(`알 수 없는 옵션: ${unknown.join(' ')}`);
    console.log(['사용법: node codex-sandbox-win32.mjs [--run] [--include-elevated] [--self-test]',
      '  옵션 없음            미리 보기만 하고 끝냅니다',
      '  --run                측정합니다',
      '  --include-elevated   elevated 방식도 포함합니다 (계정/방화벽 규칙이 남을 수 있음)',
      '  --self-test          Codex 없이 판정과 정리 코드를 검사합니다'].join('\n'));
    return unknown.length ? 2 : 0;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Node 22 이상이 필요합니다.'); return 2; }
  if (flags.includes('--self-test')) return selfTest();
  if (!WIN) { console.error('Windows에서만 측정할 수 있습니다. 다른 OS에서는 --self-test만 됩니다.'); return 2; }
  const redact = defaultRedactor();
  try {
    const includeElevated = flags.includes('--include-elevated');
    const context = { codex: findCodex(), modes: modesFor(includeElevated), facts: accountFacts(), redact };
    const accounts = accountSnapshot();
    if (!flags.includes('--run')) { printPlan({ ...context, accounts }); return 0; }
    if (context.facts.elevatedToken !== false && !includeElevated) {
      console.error('관리자 권한 창이거나 권한을 확인하지 못했습니다. 이 상태에서는 Codex가 묻지 않고 계정을 만들 수 있으니 일반 창에서 다시 실행하세요.');
      return 2;
    }
    await measure({ ...context, accountsBefore: accounts });
    return 0;
  } catch (error) {
    console.error(redact(`오류: ${error.message}`));
    return 1;
  }
}

process.exitCode = await main();
