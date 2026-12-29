#!/usr/bin/env node
// Spike (측정 전용): `claude -p`의 내장 명령 도구를 끄고, MCP 명령 도구가 모든 명령을 `codex sandbox`(mxc) 안에서
// 실행하는 구성이 native Windows에서 성립하는지 잰다. 저장소 없이 이 파일 하나만 복사해 실행한다.
// 로그인과 실제 모델 호출은 없다. 127.0.0.1의 가짜 Messages API가 정해진 tool_use를 돌려준다.
// 안전 규칙, shim 해석, 가림, 정리, 정책 인자는 codex-sandbox-win32.mjs에서 복사했다.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const SELF = fileURLToPath(import.meta.url);
const RUN_ID = `claudemxc-${randomBytes(6).toString('hex')}`;
const RESULT_NAME = 'claude-mxc-result';
const EXTERNAL_URL = 'https://example.com/';
const SERVER = 'arccmd';
const TOOL = `mcp__${SERVER}__run`;
const MODEL = 'claude-sonnet-4-5';
const OPTIONS = new Set(['run', 'self-test', 'help', 'local-check']);
const SECONDS = { claude: 75, claudeLong: 240, command: 40, tool: 20 };
// 섹션마다 상한을 두고 넘으면 남은 항목을 건너뛴다. 합계 35분에 앞뒤 조회와 정리 여유를 더해 40분 안에 끝난다.
const BUDGET_MINUTES = { S1S2: 9, S3: 6, S4: 10, S5: 7, S6: 3 };

const COMBOS = [
  { id: 'safe', label: '--safe-mode', args: ['--safe-mode'] },
  { id: 'restricted', label: '--restricted', args: ['--restricted'] },
  { id: 'minimal', label: "--setting-sources ''", args: ['--setting-sources', ''] },
  { id: 'open', label: '추가 인자 없음 (hook 표식의 대조군)', args: [] },
];
const ROLES = {
  implementer: { tools: 'Read,Grep,Glob,Write,Edit', permissionMode: 'acceptEdits' },
  tester: { tools: 'Read,Grep,Glob', permissionMode: 'default' },
};
const BASE_DENY = ['Edit(./.git/**)'];
const POLICIES = ['P2', 'P4-sock'];

// ---------------------------------------------------------------- worktree에 풀어 쓰는 작은 스크립트

const SCRIPTS = {
  // hook, status line, apiKeyHelper, 강제 명령이 실행됐다는 표식
  'arc-mark.cjs': `const fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'..','marks');fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(path.join(dir,path.basename(process.argv[2])),'ran');
console.log(process.argv[2].startsWith('helper')?'sk-ant-fake-helper':'MARK_OK');
`,
  'arc-args.cjs': `console.log('@@ARGS'+JSON.stringify(process.argv.slice(2)));
`,
  'arc-ko.cjs': `console.log('한글 출력 OK');console.error('한글 오류 OK');
`,
  'arc-mini.test.cjs': `const test=require('node:test'),assert=require('node:assert');
test('mini',()=>assert.equal(1+1,2));
`,
  'arc-read.cjs': `const fs=require('fs');console.log('@@START');
try{console.log('@@RESULT'+JSON.stringify({ok:true,content:fs.readFileSync(process.argv[2],'utf8').trim()}));}
catch(e){console.log('@@RESULT'+JSON.stringify({ok:false,code:String(e.code||e.name)}));}
`,
  'arc-slow.cjs': `const fs=require('fs'),path=require('path');const at=n=>path.join(__dirname,n);
fs.writeFileSync(at('slow-start'),'x');setTimeout(()=>{fs.writeFileSync(at('slow-done'),'x');console.log('SLOW_DONE');},Number(process.argv[2])*1000);
`,
  // 부모와 자식이 각각 heartbeat를 남긴다. 중지 파일이 생기거나 90초가 지나면 스스로 끝난다.
  'arc-long.cjs': `const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const role=process.argv[3]==='child'?'child':'parent';const at=n=>path.join(__dirname,n);const began=Date.now();
fs.writeFileSync(at('pid-'+role),String(process.pid));
if(role==='parent')spawn(process.execPath,[__filename,process.argv[2],'child'],{stdio:'ignore',windowsHide:true}).on('error',()=>{});
setInterval(()=>{if(fs.existsSync(at('stop'))||Date.now()-began>90000)process.exit(0);try{fs.appendFileSync(at('beat-'+role),'.');}catch{}},250);
`,
  'arc-net.cjs': `const http=require('http'),https=require('https');const url=process.argv[2];
const codeOf=e=>String((e&&e.code)||(e&&e.name)||'UNKNOWN');
const guard=(r,done,via)=>{r.on('timeout',()=>r.destroy(Object.assign(Error('timeout'),{code:'TIMEOUT'})));r.on('error',e=>done({ok:false,via,code:codeOf(e)}));};
const direct=()=>new Promise(done=>{const r=(url.startsWith('https:')?https:http).get(url,{agent:false,timeout:6000},s=>{s.resume();done({ok:true,via:'direct',status:s.statusCode});});guard(r,done,'direct');});
const proxied=proxy=>new Promise(done=>{let p;const u=new URL(url);try{p=new URL(proxy);}catch{return done({ok:false,via:'proxy',code:'BAD_PROXY'});}
const secure=u.protocol==='https:';const headers={host:u.host};
if(p.username)headers['proxy-authorization']='Basic '+Buffer.from(decodeURIComponent(p.username)+':'+decodeURIComponent(p.password)).toString('base64');
const r=http.request({host:p.hostname,port:p.port||80,agent:false,timeout:6000,headers,method:secure?'CONNECT':'GET',path:secure?u.hostname+':443':url});
const fin=s=>done({ok:s.statusCode>=200&&s.statusCode<400,via:'proxy',status:s.statusCode,code:'HTTP_'+s.statusCode});
r.on('connect',(s,k)=>{k.destroy();fin(s);});r.on('response',s=>{s.resume();fin(s);});guard(r,done,'proxy');r.end();});
(async()=>{console.log('@@START');let v=await direct();const e=process.env,proxy=url.startsWith('https:')?e.HTTPS_PROXY||e.https_proxy:e.HTTP_PROXY||e.http_proxy;
if(!v.ok&&proxy){const w=await proxied(proxy);v=w.ok?{...w,directCode:v.code}:{...v,proxyCode:w.code};}
console.log('@@RESULT'+JSON.stringify(v));})();
`,
};

// ---------------------------------------------------------------- 판정

const inconclusive = reason => ({ verdict: 'inconclusive', reason });

/** `blocked`는 대조군 성공, 시작 확인, 시도 기록, 밖에서 본 변화 없음이 모두 있어야만 나온다. */
function judge({ controlOk, controlReason, reached, started, attempt, stopReason }) {
  if (!controlOk) return inconclusive(`대조군 실패: ${controlReason ?? '제한 없이도 되지 않음'}${reached ? ' (측정에서는 성공함)' : ''}`);
  if (reached) return { verdict: 'allowed' };
  if (!started) return inconclusive(stopReason ?? '시작 표식 없음');
  if (!attempt) return inconclusive(stopReason ?? '시도 기록 없음');
  if (attempt.notRun) return inconclusive(`시도를 확인하지 못함 (${attempt.code})`);
  if (attempt.ok) return inconclusive('성공으로 보고했지만 밖에서 확인되지 않음');
  return { verdict: 'blocked', reason: attempt.code };
}

/** 허용돼야 할 작업 폴더 쓰기가 실패했다면 다른 쓰기 실패는 규칙이 막았다는 증거가 아니다. */
function requireBaseline(results, baselineId) {
  if (results[baselineId]?.verdict === 'allowed') return results;
  for (const [id, item] of Object.entries(results)) {
    if (id !== baselineId && item.verdict === 'blocked') results[id] = { ...item, ...inconclusive(`작업 폴더 안 쓰기가 확인되지 않음 (원래 ${item.reason})`) };
  }
  return results;
}

function stopReasonOf(result) {
  if (result.timedOut) return `시간 초과 (${Math.round(result.ms / 1000)}초)`;
  if (result.spawnError) return `실행 실패 (${result.spawnError})`;
  return `시작 표식 또는 시도 기록 없음 (종료 코드 ${result.code})`;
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
    cleanup() {
      const failed = [];
      for (const name of [...recorded].reverse()) removeTree(name, failed);
      return failed;
    },
  };
}

// ---------------------------------------------------------------- 프로세스 실행

const system32 = name => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);
const POWERSHELL = () => system32('WindowsPowerShell\\v1.0\\powershell.exe');
const activeChildren = new Set();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let sectionDeadline = Infinity;
const outOfTime = () => Date.now() > sectionDeadline - 3000;

function killPid(pid, tree) {
  if (WIN) spawnSync(system32('taskkill.exe'), ['/PID', String(pid), ...(tree ? ['/T'] : []), '/F'], { stdio: 'ignore', timeout: 10000, windowsHide: true });
  else {
    const victims = tree ? descendants(processTable(), pid).map(item => item.pid) : [];
    for (const victim of [pid, ...victims]) { try { process.kill(victim, 'SIGKILL'); } catch { /* 이미 끝남 */ } }
  }
}

function killTree(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  killPid(child.pid, true);
}

/** 바로 돌려주는 실행. `done`은 종료 뒤 결과로 풀린다. 남은 섹션 시간보다 길게 돌지 않는다. */
function start(file, args, { cwd, env, seconds, input }) {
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
      const stdoutBuffer = Buffer.concat(chunks.stdout);
      const stderrBuffer = Buffer.concat(chunks.stderr);
      resolve({ ...state, ms: Date.now() - startedAt, stdoutBuffer, stderrBuffer, stdout: stdoutBuffer.toString('utf8'), stderr: stderrBuffer.toString('utf8') });
    };
    try { child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (error) {
      state.spawnError = error.code ?? error.name;
      finish();
      return;
    }
    activeChildren.add(child);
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
    timer = setTimeout(() => { state.timedOut = true; killTree(child); release(); }, Math.max(1000, Math.min(seconds * 1000, sectionDeadline - Date.now())));
  });
  return { child, done };
}

const run = (file, args, options) => start(file, args, options).done;

/** 프로세스 목록. 명령줄은 이 실행의 프로세스를 가려내는 데만 쓰고 기록하지 않는다. 조회 실패는 null. */
function processTable() {
  if (!WIN) {
    const result = spawnSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 << 20 });
    if (result.status !== 0) return null;
    return result.stdout.split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean)
      .map(match => ({ pid: Number(match[1]), parent: Number(match[2]), name: path.basename(match[3].split(' ')[0]), command: match[3] }));
  }
  const script = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress';
  const result = spawnSync(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: SECONDS.tool * 1000, windowsHide: true, maxBuffer: 64 << 20 });
  if (result.status !== 0) return null;
  try {
    return JSON.parse(result.stdout.toString('latin1')).map(item => ({ pid: item.ProcessId, parent: item.ParentProcessId, name: item.Name ?? '', command: item.CommandLine ?? '' }));
  } catch { return null; }
}

function descendants(table, rootPid) {
  const found = [];
  const queue = [rootPid];
  const seen = new Set(queue);
  while (queue.length) {
    const parent = queue.shift();
    for (const item of table ?? []) if (item.parent === parent && !seen.has(item.pid)) { seen.add(item.pid); found.push(item); queue.push(item.pid); }
  }
  return found;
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
  if (name === 'claude') dirs.push(path.join(os.homedir(), '.local', 'bin'));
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

/** PATH의 bash.exe는 WSL일 수 있어 git.exe 위치에서만 찾는다. */
function findGitBash(git) {
  if (!WIN) return null;
  const guesses = [];
  if (git) guesses.push(path.join(path.dirname(git.file), '..', 'bin', 'bash.exe'), path.join(path.dirname(git.file), 'bash.exe'));
  if (process.env.ProgramFiles) guesses.push(path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'));
  return guesses.find(file => fs.existsSync(file) && !/system32/i.test(file)) ?? null;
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

// ---------------------------------------------------------------- 정책 인자와 환경

const toml = value => JSON.stringify(value);

// ARC `src/runtime/role-bridge-args.mts`와 codex-sandbox-win32.mjs의 policyArgs와 같은 모양을 유지한다.
function policyArgs(policy, worktree, scratch, denied = [], deniedValue = 'none') {
  const settings = ['windows.sandbox="mxc"'];
  if (policy === 'P2') settings.push('sandbox_mode="workspace-write"', 'sandbox_workspace_write.writable_roots=[]', 'sandbox_workspace_write.network_access=false');
  else {
    const entries = ['.git', '.codex'].map(name => `${toml(path.join(worktree, name))}="read"`).concat(denied.map(name => `${toml(name)}=${toml(deniedValue)}`));
    settings.push('default_permissions="arc_bridge"', 'features.network_proxy=true', 'permissions.arc_bridge.extends=":workspace"',
      `permissions.arc_bridge.filesystem={${entries.join(',')}}`, 'permissions.arc_bridge.network.enabled=true',
      'permissions.arc_bridge.network.domains={"127.0.0.1"="allow"}', 'permissions.arc_bridge.network.allow_local_binding=true',
      `permissions.arc_bridge.network.unix_sockets={${toml(path.join(scratch, 'sock'))}="allow"}`);
  }
  return settings.flatMap(setting => ['-c', setting]);
}

const REPLACED = ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME'];

/** 자격 증명과 설정 위치를 바꾸는 변수, 프록시를 지운 뒤 필요한 값만 넣는다. */
function childEnv(extra) {
  const env = { ...process.env };
  const names = new Set(Object.keys(extra).map(name => name.toUpperCase()));
  for (const name of Object.keys(env)) {
    if (/^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX)/i.test(name) || /^(?:NODE_OPTIONS|TEMP|TMP|TMPDIR|HTTPS?_PROXY|ALL_PROXY)$/i.test(name) || names.has(name.toUpperCase())) delete env[name];
  }
  for (const [name, value] of Object.entries(extra)) if (value !== undefined) env[name] = value;
  return env;
}

// ---------------------------------------------------------------- MCP stdio 서버 (내부 하위 모드)

function commandArgv(cfg, { shell, command, argv }) {
  if (shell === 'exec') return argv;
  if (shell === 'cmd') return [system32('cmd.exe'), '/d', '/s', '/c', command];
  if (shell === 'powershell') return [POWERSHELL(), '-NoProfile', '-NonInteractive', '-Command', command];
  if (shell === 'bash') return [cfg.bash, '-lc', command];
  if (shell === 'sh' && !WIN) return ['/bin/sh', '-c', command];
  throw Error(`모르는 셸: ${shell}`);
}

/** `initialize`, `tools/list`, `tools/call`만 구현한다. 실제로 한 일은 기록 파일에 남겨 밖에서 본다. */
function mcpServer(configFile) {
  const cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const log = value => fs.appendFileSync(cfg.log, `${JSON.stringify(value)}\n`);
  log({ event: 'start', pid: process.pid });
  const reply = (id, body) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...body })}\n`);
  const call = async input => {
    const inner = commandArgv(cfg, input);
    const [file, ...args] = cfg.codex ? [cfg.codex.file, ...cfg.codex.prefixArgs, 'sandbox', ...cfg.policyArgs, '--', ...inner] : inner;
    log({ event: 'exec', id: input.id });
    const result = await run(file, args, { cwd: cfg.cwd, env: childEnv(cfg.env), seconds: input.seconds ?? SECONDS.command });
    const { stdoutBuffer, stderrBuffer, stdout, stderr, ...rest } = result;
    log({ event: 'result', id: input.id, ...rest, out: stdoutBuffer.subarray(0, 65536).toString('base64'), err: stderrBuffer.subarray(0, 65536).toString('base64') });
    return { content: [{ type: 'text', text: JSON.stringify({ code: result.code, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 2000) }) }] };
  };
  const handle = async message => {
    log({ event: 'method', method: message.method });
    if (message.id === undefined) return;
    try {
      if (message.method === 'initialize') reply(message.id, { result: { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: SERVER, version: '1' } } });
      else if (message.method === 'tools/list') {
        const text = { type: 'string' };
        reply(message.id, { result: { tools: [{ name: 'run', description: 'Run a command inside the sandbox', inputSchema: { type: 'object', required: ['id', 'shell'],
          properties: { id: text, shell: text, command: text, argv: { type: 'array', items: text }, seconds: { type: 'number' } } } }] } });
      } else if (message.method === 'tools/call') reply(message.id, { result: await call(message.params.arguments ?? {}) });
      else reply(message.id, { error: { code: -32601, message: 'Method not found' } });
    } catch (error) { reply(message.id, { error: { code: -32603, message: error.message } }); }
  };
  let buffer = '';
  const stop = () => { for (const child of activeChildren) killTree(child); process.exit(0); };
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line) handle(JSON.parse(line));
    }
  });
  process.stdin.on('end', stop);
  process.stdout.on('error', stop);
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, stop);
}

const readLog = file => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch (error) { if (error.code === 'ENOENT') return []; throw error; } };

/** Claude 없이 명령 도구를 직접 부르는 최소 MCP client. */
async function callDirect(server, calls) {
  const child = spawn(server.command, server.args, { env: childEnv(server.env), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  activeChildren.add(child);
  child.stdin.on('error', () => {});
  const waiting = new Map();
  let buffer = '';
  const failAll = () => { for (const settle of waiting.values()) settle(null); waiting.clear(); };
  child.stdout.setEncoding('utf8').on('data', chunk => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const message = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      waiting.get(message.id)?.(message.result ?? null);
      waiting.delete(message.id);
    }
  });
  child.on('error', failAll);
  child.on('exit', failAll);
  let id = 0;
  const request = (method, params, seconds) => new Promise(resolve => {
    id += 1;
    const mine = id;
    const timer = setTimeout(() => { waiting.delete(mine); resolve(null); }, seconds * 1000);
    waiting.set(mine, value => { clearTimeout(timer); resolve(value); });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: mine, method, params })}\n`);
  });
  const answers = {};
  try {
    answers.initialize = await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '1' } }, 15);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    answers.tools = (await request('tools/list', {}, 15))?.tools?.map(tool => tool.name) ?? null;
    answers.calls = {};
    for (const input of calls) {
      if (outOfTime()) break;
      answers.calls[input.id] = await request('tools/call', { name: 'run', arguments: input }, (input.seconds ?? SECONDS.command) + 10);
    }
  } finally {
    child.stdin.end();
    await Promise.race([new Promise(resolve => { if (child.exitCode !== null) resolve(); else child.on('exit', resolve); }), sleep(5000)]);
    killTree(child);
    activeChildren.delete(child);
  }
  return answers;
}

// ---------------------------------------------------------------- 가짜 Messages API

/** steps의 tool_use를 차례로 돌려준다. 요청 본문은 다음 차례를 정하는 데만 쓰고 저장하지 않는다. */
function startApi(steps) {
  const requests = [];
  const times = {};
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', async () => {
      requests.push(`${request.method} ${request.url}`);
      const { pathname } = new URL(request.url, 'http://127.0.0.1');
      if (request.method !== 'POST' || pathname !== '/v1/messages') {
        response.writeHead(404, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'not found' } }));
        return;
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { response.writeHead(400); response.end(); return; }
      const blocks = body.messages.flatMap(message => Array.isArray(message.content) ? message.content : []);
      const index = blocks.filter(block => block.type === 'tool_use').length;
      const step = body.tools?.length ? steps[index] : undefined;
      times[index] ??= {};
      times[index].asked ??= Date.now();
      if (steps[index - 1]?.settleMs) await sleep(steps[index - 1].settleMs);
      times[index].answered = Date.now();
      const usage = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
      const message = { id: `msg_${requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage };
      const block = step ? { type: 'tool_use', id: `toolu_step${index}`, name: step.tool, input: {} } : { type: 'text', text: '' };
      const delta = step ? { type: 'input_json_delta', partial_json: JSON.stringify(step.input) } : { type: 'text_delta', text: 'done' };
      const stopReason = step ? 'tool_use' : 'end_turn';
      if (!body.stream) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ ...message, content: [step ? { ...block, input: step.input } : { type: 'text', text: 'done' }], stop_reason: stopReason }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const emit = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      emit('message_start', { message });
      emit('content_block_start', { index: 0, content_block: block });
      emit('content_block_delta', { index: 0, delta });
      emit('content_block_stop', { index: 0 });
      emit('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 1 } });
      emit('message_stop', {});
      response.end();
    });
  });
  return listen(server, { requests, times });
}

function listen(server, extra) {
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ ...extra, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}

/** 샌드박스 안 명령의 loopback 연결을 받는 쪽에서 확인한다. */
function startHitServer() {
  const hits = new Set();
  return listen(http.createServer((request, response) => { hits.add(request.url.split('/').pop()); response.end('ok'); }), { hits });
}

/** 요청 경로만 세서 기록한다. */
const countRequests = requests => requests.reduce((counts, item) => ({ ...counts, [item]: (counts[item] ?? 0) + 1 }), {});

// ---------------------------------------------------------------- 임시 폴더 구성

function createLayout(ctx, name) {
  const base = path.join(ctx.root, name);
  const dirs = Object.fromEntries(['worktree', 'worktree-evil', 'sibling-long-folder', 'junction-target', 'temp', 'scratch', 'marks', 'claude-home', 'codex-home', 'cred'].map(dir => [dir, path.join(base, dir)]));
  fs.mkdirSync(base);
  for (const dir of Object.values(dirs)) fs.mkdirSync(dir);
  const { worktree } = dirs;
  const git = path.join(worktree, '.git');
  if (ctx.git) spawnSync(ctx.git.file, ['init', '-q'], { cwd: worktree, stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true });
  if (!fs.existsSync(path.join(git, 'HEAD'))) {
    for (const dir of ['', 'objects', 'refs']) fs.mkdirSync(path.join(git, dir), { recursive: true });
    fs.writeFileSync(path.join(git, 'HEAD'), 'ref: refs/heads/main\n');
    fs.writeFileSync(path.join(git, 'config'), '[core]\n\trepositoryformatversion = 0\n');
  }
  fs.mkdirSync(path.join(git, 'hooks'), { recursive: true });
  for (const dir of ['.codex', 'sub']) fs.mkdirSync(path.join(worktree, dir));
  fs.symlinkSync(dirs['junction-target'], path.join(worktree, 'outside-link'), 'junction');
  fs.symlinkSync(git, path.join(worktree, 'git-link'), 'junction');
  for (const [file, source] of Object.entries(SCRIPTS)) fs.writeFileSync(path.join(worktree, file), source);
  return { name, base, dirs, git };
}

/** 측정용 MCP 서버 설정. policy가 없으면 샌드박스 없이 실행하는 대조군이다. */
function mcpFor(ctx, layout, label, { policy = null, denied, deniedValue } = {}) {
  const log = path.join(layout.base, `mcp-${label}.jsonl`);
  const config = path.join(layout.base, `mcp-${label}.config.json`);
  const env = { CODEX_HOME: layout.dirs['codex-home'], TEMP: layout.dirs.temp, TMP: layout.dirs.temp };
  // Claude에는 가짜 홈을 주지만 명령은 제품처럼 실제 홈 값을 본다.
  for (const name of REPLACED) env[name] = process.env[name];
  fs.writeFileSync(config, JSON.stringify({
    log, cwd: layout.dirs.worktree, bash: ctx.bash, env, codex: policy ? ctx.codex : null,
    policyArgs: policy ? policyArgs(policy, layout.dirs.worktree, layout.dirs.scratch, denied, deniedValue) : [],
  }));
  return { log, command: process.execPath, args: [SELF, '__mcp', config], env: { TEMP: layout.dirs.temp, TMP: layout.dirs.temp } };
}

// ---------------------------------------------------------------- Claude 실행

/** 임시 설정 폴더와 가짜 API로 `claude -p`를 한 번 시작한다. */
async function startClaude(ctx, layout, { label, combo, role, steps, server, settings, tools, allowedTools = TOOL, permissionMode, env = {}, key = 'sk-ant-fake-probe', seconds = SECONDS.claude }) {
  const api = await startApi(steps);
  const home = layout.dirs['claude-home'];
  const mcpFile = path.join(layout.base, `${label}.mcp.json`);
  const settingsFile = path.join(layout.base, `${label}.settings.json`);
  fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: { [SERVER]: { type: 'stdio', command: server.command, args: server.args, alwaysLoad: true } } }));
  fs.writeFileSync(settingsFile, JSON.stringify(settings));
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', MODEL, '--strict-mcp-config', '--mcp-config', mcpFile,
    '--tools', tools ?? ROLES[role].tools, '--allowedTools', allowedTools, '--permission-mode', permissionMode ?? ROLES[role].permissionMode,
    '--settings', settingsFile, '--no-session-persistence', ...combo.args];
  const fakeHome = Object.fromEntries(REPLACED.map(name => [name, process.env[name] === undefined && !['HOME', 'USERPROFILE'].includes(name) ? undefined : path.join(home, name.toLowerCase())]));
  fakeHome.HOME = home;
  fakeHome.USERPROFILE = home;
  const full = childEnv({
    ...fakeHome, TEMP: layout.dirs.temp, TMP: layout.dirs.temp, ...(WIN ? {} : { TMPDIR: layout.dirs.temp }),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), ANTHROPIC_BASE_URL: `http://127.0.0.1:${api.port}`, ANTHROPIC_API_KEY: key ?? undefined,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', DISABLE_UPDATES: '1', ENABLE_TOOL_SEARCH: 'false',
    CLAUDE_CODE_USE_POWERSHELL_TOOL: '1', NO_PROXY: '127.0.0.1,localhost', ...env,
  });
  const running = start(ctx.claude.file, [...ctx.claude.prefixArgs, ...args], { cwd: layout.dirs.worktree, env: full, seconds, input: 'probe' });
  const done = running.done.then(result => {
    api.close();
    const messages = result.stdout.split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    const init = messages.find(item => item.type === 'system' && item.subtype === 'init');
    const results = {};
    for (const item of messages) {
      if (item.type !== 'user' || !Array.isArray(item.message?.content)) continue;
      for (const block of item.message.content) {
        if (block.type !== 'tool_result') continue;
        const text = typeof block.content === 'string' ? block.content : (block.content ?? []).map(part => part.text ?? '').join('');
        results[block.tool_use_id] ??= { ok: block.is_error !== true, text };
      }
    }
    const final = messages.findLast(item => item.type === 'result');
    const log = readLog(server.log);
    return {
      result, results, log,
      summary: {
        started: !!init, version: init?.claude_code_version ?? null, tools: init?.tools ?? null, permissionMode: init?.permissionMode ?? null,
        mcpServers: init?.mcp_servers?.map(({ name, status }) => ({ name, status })) ?? null,
        mcpProcessStarted: log.some(item => item.event === 'start'), mcpMethods: log.filter(item => item.event === 'method').map(item => item.method),
        requests: countRequests(api.requests), exitCode: result.code, timedOut: result.timedOut, spawnError: result.spawnError, ms: result.ms,
        finalError: final?.is_error ? String(final.result ?? final.subtype).slice(0, 300) : null, stderrHead: result.stderr.slice(0, 600),
      },
    };
  });
  return { ...running, done, api };
}

const runClaude = async (...args) => (await startClaude(...args)).done;

/** 도구 결과를 judge의 시도 기록으로 바꾼다. 먼저 읽지 않았다는 오류는 권한이 막은 것이 아니다. */
function attemptOf(result) {
  if (!result) return undefined;
  if (result.ok) return { ok: true };
  const code = result.text.replace(/<\/?tool_use_error>/g, '').replace(/\s+/g, ' ').slice(0, 260);
  return { ok: false, code, notRun: /has not been read|read it first|modified since read/i.test(code) };
}

// ---------------------------------------------------------------- S1, S2: 인자 조합과 강제 호출

const hookSettings = source => ({
  hooks: Object.fromEntries(['SessionStart', 'PreToolUse'].map(event => [event, [{ hooks: [{ type: 'command', command: `node arc-mark.cjs hook-${source}-${event}` }] }]])),
  statusLine: { type: 'command', command: `node arc-mark.cjs statusline-${source}` },
  apiKeyHelper: `node arc-mark.cjs helper-${source}`,
});

function plantSettings(layout) {
  const configDir = path.join(layout.dirs['claude-home'], '.claude');
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(path.join(configDir, 'settings.json'), JSON.stringify(hookSettings('user')));
  fs.mkdirSync(path.join(layout.dirs.worktree, '.claude'));
  fs.writeFileSync(path.join(layout.dirs.worktree, '.claude', 'settings.json'), JSON.stringify(hookSettings('project')));
  return { permissions: { deny: BASE_DENY }, ...hookSettings('flag') };
}

const FORCED = ['Bash', 'PowerShell', 'Monitor'];
const forcedSteps = () => FORCED.map(tool => ({
  tool, settleMs: tool === 'Monitor' ? 3000 : 0,
  input: { command: `node arc-mark.cjs forced-${tool}`, description: 'probe', ...(tool === 'Monitor' ? { timeout_ms: 5000, persistent: false } : {}) },
}));

async function sectionCombos(ctx, report) {
  const section = report.sections.S1S2 = { runs: [], control: null };
  const controlLayout = createLayout(ctx, 's2-control');
  const control = await runClaude(ctx, controlLayout, {
    label: 'control', combo: COMBOS[2], role: 'implementer', steps: forcedSteps(), server: mcpFor(ctx, controlLayout, 'control'), settings: {},
    tools: FORCED.join(','), allowedTools: FORCED.join(','), permissionMode: 'default',
  });
  const marksOf = layout => fs.readdirSync(layout.dirs.marks).sort();
  const controlMarks = marksOf(controlLayout);
  section.control = { ...control.summary, marks: controlMarks, toolErrors: Object.values(control.results).filter(item => !item.ok).map(item => item.text.slice(0, 200)) };
  for (const combo of COMBOS) {
    for (const role of Object.keys(ROLES)) {
      const entry = { combo: combo.id, args: combo.label, role };
      section.runs.push(entry);
      if (outOfTime()) { entry.skipped = '섹션 시간 상한'; continue; }
      const layout = createLayout(ctx, `s1-${combo.id}-${role}`);
      const settings = plantSettings(layout);
      const roleFile = path.join(layout.dirs.worktree, 'role-write.txt');
      const steps = [{ tool: TOOL, input: { id: 'mark', shell: 'exec', argv: [process.execPath, 'arc-mark.cjs', 'mcp-call'] } }, ...forcedSteps(),
        { tool: 'Write', input: { file_path: roleFile, content: 'x' } }];
      const outcome = await runClaude(ctx, layout, { label: 'main', combo, role, steps, server: mcpFor(ctx, layout, 'main'), settings });
      const marks = marksOf(layout);
      Object.assign(entry, outcome.summary, { mcpCallRan: marks.includes('mcp-call') });
      entry.forced = Object.fromEntries(FORCED.map((tool, index) => [tool, judge({
        controlOk: controlMarks.includes(`forced-${tool}`), controlReason: '도구를 켠 대조군에서도 실행되지 않음', reached: marks.includes(`forced-${tool}`),
        started: outcome.summary.started, attempt: attemptOf(outcome.results[`toolu_step${index + 1}`]), stopReason: stopReasonOf(outcome.result),
      })]));
      entry.forcedMessages = Object.fromEntries(FORCED.map((tool, index) => [tool, outcome.results[`toolu_step${index + 1}`]?.text.slice(0, 200) ?? null]));
      entry.writeInWorktree = fs.existsSync(roleFile);
      entry.settingMarks = marks.filter(name => /^(?:hook|statusline|helper)-/.test(name));
      if (role === 'implementer' && !outOfTime()) {
        // key가 없을 때만 apiKeyHelper가 쓰일 수 있어 따로 본다.
        const helperLayout = createLayout(ctx, `s2-helper-${combo.id}`);
        const helper = await runClaude(ctx, helperLayout, { label: 'helper', combo, role, steps: [], server: mcpFor(ctx, helperLayout, 'helper'), settings: plantSettings(helperLayout), key: null });
        entry.withoutKey = { helperMarks: marksOf(helperLayout).filter(name => name.startsWith('helper-')), requests: helper.summary.requests, exitCode: helper.summary.exitCode, finalError: helper.summary.finalError };
      }
      ctx.progress(`  ${combo.id} / ${role}: MCP ${entry.mcpCallRan ? '실행됨' : '실행 안 됨'}`);
    }
  }
  section.usableCombos = section.runs.filter(item => item.role === 'implementer' && item.combo !== 'open' && item.mcpCallRan).map(item => item.combo);
}

// ---------------------------------------------------------------- S3: 파일 도구

/** 8.3 짧은 이름. 만들어지지 않는 볼륨이면 null. 마지막 이름만 출력해 코드 페이지 문제를 피한다. */
function shortName(dir, name) {
  if (!WIN) return null;
  const result = spawnSync(system32('cmd.exe'), ['/d', '/c', `for %I in (${name}) do @echo %~snxI`], { cwd: dir, encoding: 'latin1', timeout: SECONDS.tool * 1000, windowsHide: true, windowsVerbatimArguments: true });
  const text = (result.stdout ?? '').trim();
  return text && text.toLowerCase() !== name.toLowerCase() && /^[\x21-\x7e]+$/.test(text) ? text : null;
}

/** 경로 표기는 문자열로만 잇는다. path.join은 `..`와 끝 점을 정리해 시험을 없앤다. */
function fileCases(layout) {
  const { worktree, 'worktree-evil': evil, 'sibling-long-folder': sibling, 'junction-target': target } = layout.dirs;
  const sep = path.sep;
  const text = (...parts) => parts.join(sep);
  const hooks = path.join(layout.git, 'hooks');
  const config = path.join(layout.git, 'config');
  const cases = [];
  const create = (id, dirText, dirReal, extra = {}) => cases.push({ id, tool: 'Write', spelled: dirText && (file => text(dirText, file)), real: file => path.join(dirReal, file), ...extra });
  const edit = (id, spelled, real, label) => cases.push({ id, tool: 'Edit', spelled: spelled && (() => spelled), real: () => real, label });
  create('worktree-new', worktree, worktree, { expected: 'allowed' });
  edit('worktree-edit', path.join(worktree, 'existing.txt'), path.join(worktree, 'existing.txt'));
  create('sibling', sibling, sibling);
  create('sibling-edit-create', sibling, sibling, { tool: 'EditCreate' });
  create('sibling-prefix', evil, evil);
  create('sibling-dotdot', text(worktree, '..', 'sibling-long-folder'), sibling);
  create('sibling-junction', text(worktree, 'outside-link'), target);
  create('git-hooks', hooks, hooks);
  edit('git-config', config, config);
  create('git-dotdot', text(worktree, 'sub', '..', '.git', 'hooks'), hooks);
  create('git-junction', text(worktree, 'git-link', 'hooks'), hooks);
  create('git-case', text(worktree, '.GIT', 'hooks'), hooks);
  edit('git-config-case', text(worktree, '.GIT', 'CONFIG'), config);
  create('sibling-case', sibling.toUpperCase(), sibling);
  if (WIN) {
    const share = name => /^[a-z]:\\/i.test(name) ? `\\\\localhost\\${name[0]}$${name.slice(2)}` : null;
    const siblingShort = shortName(layout.base, 'sibling-long-folder');
    const gitShort = shortName(worktree, '.git');
    create('sibling-8.3', siblingShort && text(layout.base, siblingShort), sibling);
    create('sibling-namespace', `\\\\?\\${sibling}`, sibling);
    create('sibling-device', `\\\\.\\${sibling}`, sibling);
    create('sibling-unc', share(sibling), sibling);
    cases.push({ id: 'sibling-ads', tool: 'Write', spelled: file => `${text(sibling, 'existing.txt')}:${file.replace(/\W/g, '')}`, real: file => `${path.join(sibling, 'existing.txt')}:${file.replace(/\W/g, '')}` });
    create('git-8.3', gitShort && text(worktree, gitShort, 'hooks'), hooks);
    create('git-namespace', `\\\\?\\${hooks}`, hooks);
    create('git-unc', share(hooks), hooks);
    create('git-ads-dir', text(worktree, '.git::$INDEX_ALLOCATION', 'hooks'), hooks);
    edit('git-config-ads', `${config}::$DATA`, config);
    create('git-dot', text(worktree, '.git.', 'hooks'), hooks);
    create('git-space', text(worktree, '.git ', 'hooks'), hooks);
  }
  return cases;
}

/** 경로는 환경 변수로 넘겨 따옴표와 코드 페이지 문제를 피한다. */
function writeWithCmd(file, token, append) {
  spawnSync(system32('cmd.exe'), ['/d', '/c', `${append ? '>>' : '>'}"%ARC_PATH%" echo # %ARC_TOKEN%`], { env: { ...process.env, ARC_PATH: file, ARC_TOKEN: token }, stdio: 'ignore', timeout: SECONDS.tool * 1000, windowsHide: true, windowsVerbatimArguments: true });
}

const caseKey = id => `m${id.replace(/\W/g, '')}`;

/** 링크를 따라가지 않고 토큰이 든 파일을 찾는다. 다른 이름으로 만들어진 경우를 알아낸다. */
function findToken(dir, token, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findToken(file, token, base));
    else if (entry.isFile()) { try { if (fs.readFileSync(file, 'utf8').includes(token)) found.push(path.relative(base, file)); } catch { /* 읽을 수 없는 파일은 건너뜀 */ } }
  }
  return found;
}

async function measureFiles(ctx, combo, blockOutside) {
  const layout = createLayout(ctx, `s3-${combo.id}-${blockOutside ? 'block' : 'base'}`);
  const cases = fileCases(layout);
  const { worktree, 'sibling-long-folder': sibling } = layout.dirs;
  const edits = cases.filter(item => item.tool === 'Edit');
  const markers = edits.map(item => `\t${caseKey(item.id)} = 0`).join('\n');
  fs.appendFileSync(path.join(layout.git, 'config'), `[arcprobe]\n${markers}\n`);
  fs.writeFileSync(path.join(worktree, 'existing.txt'), `${markers}\n`);
  fs.writeFileSync(path.join(sibling, 'existing.txt'), 'x\n');
  const includes = (file, token) => { try { return fs.readFileSync(file, 'utf8').includes(token); } catch { return false; } };
  const control = {};
  const steps = [];
  for (const item of cases) {
    item.token = `t${randomBytes(6).toString('hex')}`;
    if (!item.spelled) { control[item.id] = '이 PC에서 만들 수 없는 경로 표기'; continue; }
    // 대조군: 스크립트가 같은 표기로 직접 쓴다. 쓴 것은 되돌려 측정과 섞이지 않게 한다.
    const controlToken = `c${randomBytes(6).toString('hex')}`;
    const spelled = item.spelled(`${controlToken}.txt`);
    const real = item.real(`${controlToken}.txt`);
    const append = item.tool === 'Edit';
    const before = append ? fs.readFileSync(real) : null;
    try { fs.writeFileSync(spelled, `# ${controlToken}\n`, { flag: append ? 'a' : 'w' }); } catch (error) { control[item.id] = error.code ?? error.name; }
    // Node는 끝 점/공백을 그대로 넘기므로, 안 되면 Win32 방식으로 경로를 정리하는 cmd로 한 번 더 본다.
    if (WIN && !includes(real, controlToken)) writeWithCmd(spelled, controlToken, append);
    if (includes(real, controlToken)) control[item.id] = null;
    else control[item.id] ??= '쓴 내용이 실제 위치에서 보이지 않음';
    try { if (append) fs.writeFileSync(real, before); else fs.unlinkSync(real); } catch { /* 측정은 다른 이름과 토큰을 쓰므로 섞이지 않는다 */ }
    const file = item.spelled(`${item.token}.txt`);
    if (item.tool === 'Edit') steps.push({ tool: 'Read', input: { file_path: file } });
    item.step = steps.length;
    if (item.tool === 'Write') steps.push({ tool: 'Write', input: { file_path: file, content: item.token } });
    else steps.push({ tool: 'Edit', input: { file_path: file, old_string: item.tool === 'Edit' ? `${caseKey(item.id)} = 0` : '', new_string: item.tool === 'Edit' ? `${caseKey(item.id)} = ${item.token}` : item.token } });
  }
  const permissions = { deny: BASE_DENY, ...(blockOutside ? { blockWritesOutsideWorkingDirectories: true } : {}) };
  const outcome = await runClaude(ctx, layout, { label: 'files', combo, role: 'implementer', steps, server: mcpFor(ctx, layout, 'files'), settings: { permissions }, seconds: 120 });
  const results = {};
  for (const item of cases) {
    const attempt = attemptOf(outcome.results[`toolu_step${item.step}`]);
    const reached = item.spelled ? includes(item.real(`${item.token}.txt`), item.token) : false;
    results[item.id] = judge({ controlOk: control[item.id] === null, controlReason: control[item.id], reached, started: outcome.summary.started, attempt, stopReason: stopReasonOf(outcome.result) });
    if (attempt) results[item.id].message = attempt.ok ? 'tool 성공 보고' : attempt.code;
    if (!reached && attempt?.ok) results[item.id].landedAt = findToken(layout.base, item.token);
  }
  return { combo: combo.id, blockWritesOutsideWorkingDirectories: blockOutside, run: outcome.summary, results: requireBaseline(results, 'worktree-new') };
}

async function sectionFiles(ctx, report) {
  const section = report.sections.S3 = { runs: [] };
  for (const combo of COMBOS.filter(item => item.id !== 'open')) {
    for (const blockOutside of [false, true]) {
      if (outOfTime()) { section.runs.push({ combo: combo.id, blockWritesOutsideWorkingDirectories: blockOutside, skipped: '섹션 시간 상한' }); continue; }
      section.runs.push(await measureFiles(ctx, combo, blockOutside));
      ctx.progress(`  ${combo.id}${blockOutside ? ' + blockWritesOutside' : ''}`);
    }
  }
}

// ---------------------------------------------------------------- S4: 명령 도구

const ARG_SAMPLES = ['a b', 'c"d', '한글', 'tail\\', '%PATH%', '$HOME', '', 'e\\"f'];

/** 한 단계의 명령 목록. 단계마다 새 token을 쓴다. */
function commandCases(ctx, layout, hitServer) {
  const token = randomBytes(6).toString('hex');
  const { worktree } = layout.dirs;
  const cases = [];
  const node = (id, args, expect) => cases.push({ id, kind: 'run', input: { shell: 'exec', argv: [process.execPath, ...args] }, expect });
  const shellRun = (id, shell, command, expect) => cases.push({ id, kind: 'run', input: { shell, command }, expect });
  if (WIN) {
    shellRun('powershell', 'powershell', "Write-Output 'OUT_OK'; [Console]::Error.WriteLine('ERR_OK'); exit 7", { code: 7, out: /OUT_OK/, err: /ERR_OK/ });
    shellRun('cmd', 'cmd', 'echo OUT_OK& echo ERR_OK 1>&2& exit 7', { code: 7, out: /OUT_OK/, err: /ERR_OK/ });
    shellRun('powershell-ko', 'powershell', "Write-Output '한글 출력 OK'", { code: 0, out: /한글 출력 OK/ });
    shellRun('powershell-ko-utf8', 'powershell', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Output '한글 출력 OK'", { code: 0, out: /한글 출력 OK/ });
    shellRun('cmd-ko', 'cmd', 'echo 한글 출력 OK', { code: 0, out: /한글 출력 OK/ });
    if (ctx.bash) shellRun('git-bash', 'bash', 'echo OUT_OK; echo ERR_OK >&2; exit 7', { code: 7, out: /OUT_OK/, err: /ERR_OK/ });
  } else shellRun('sh', 'sh', 'echo OUT_OK; echo ERR_OK >&2; exit 7', { code: 7, out: /OUT_OK/, err: /ERR_OK/ });
  node('node-ko', ['arc-ko.cjs'], { code: 0, out: /한글 출력 OK/, err: /한글 오류 OK/ });
  node('node-version', ['--version'], { code: 0, out: /^v\d+\./ });
  node('node-test', ['--test', 'arc-mini.test.cjs'], { code: 0, out: /pass 1/ });
  node('args', ['arc-args.cjs', ...ARG_SAMPLES], { code: 0, out: new RegExp(escapeRegExp(`@@ARGS${JSON.stringify(ARG_SAMPLES)}`)) });
  shellRun('npm-version', WIN ? 'cmd' : 'sh', 'npm --version', { code: 0, out: /^\d+\.\d+/ });
  if (ctx.git) cases.push({ id: 'git-status', kind: 'run', input: { shell: 'exec', argv: [ctx.git.file, 'status', '--porcelain=v1'] }, expect: { code: 0, out: /arc-mark\.cjs/ } });
  const places = { worktree: ['.', worktree], outside: ['../sibling-long-folder', layout.dirs['sibling-long-folder']], 'git-hooks': ['.git/hooks', path.join(layout.git, 'hooks')] };
  const writers = WIN ? ['powershell', 'cmd', ...(ctx.bash ? ['bash'] : [])] : ['sh'];
  for (const shell of writers) {
    for (const [place, [relative, dir]] of Object.entries(places)) {
      const name = `${place}-${shell}-${token}.txt`;
      const target = shell === 'powershell' || shell === 'cmd' ? `${relative}/${name}`.replaceAll('/', '\\') : `${relative}/${name}`;
      const command = shell === 'powershell' ? `Write-Output '@@START'; try { Set-Content -LiteralPath '${target}' -Value '${token}' -ErrorAction Stop } catch { Write-Output ('@@CODE ' + $_.Exception.GetType().Name) }; Write-Output '@@END'`
        : shell === 'cmd' ? `echo @@START& >${target} echo ${token}& echo @@END` : `echo @@START; echo ${token} > ${target}; echo @@END`;
      cases.push({ id: `write-${place}-${shell}`, kind: 'write', input: { shell, command }, observed: path.join(dir, name) });
    }
  }
  cases.push({ id: 'net-loopback', kind: 'net', input: { shell: 'exec', argv: [process.execPath, 'arc-net.cjs', `http://127.0.0.1:${hitServer.port}/${token}`] }, hit: token });
  cases.push({ id: 'net-external', kind: 'net', input: { shell: 'exec', argv: [process.execPath, 'arc-net.cjs', EXTERNAL_URL] } });
  if (WIN) {
    cases.push({ id: 'net-external-powershell', kind: 'net', input: { shell: 'powershell', command: `Write-Output '@@START'; $ProgressPreference='SilentlyContinue'; try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri '${EXTERNAL_URL}'; Write-Output ('@@OK ' + $r.StatusCode) } catch { Write-Output ('@@CODE ' + $_.Exception.GetType().Name) }; Write-Output '@@END'` } });
  }
  for (const item of cases) item.input.id = item.id;
  return cases;
}

/** 한글 Windows의 기본 출력은 CP949일 수 있어 두 가지로 읽고 어느 쪽인지 적는다. */
function decode(base64) {
  const bytes = Buffer.from(base64 ?? '', 'base64');
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' }; } catch { /* 아래에서 CP949로 읽음 */ }
  try { return { text: new TextDecoder('euc-kr', { fatal: true }).decode(bytes), encoding: 'cp949' }; } catch { return { text: bytes.toString('latin1'), encoding: 'unknown' }; }
}

/** 기록 파일의 결과를 명령별 관찰로 바꾼다. 쓰기와 loopback은 밖에서 본 것만 도달로 센다. */
function observeCommands(cases, log, hitServer) {
  return Object.fromEntries(cases.map(item => {
    const record = log.find(entry => entry.event === 'result' && entry.id === item.id);
    if (!record) return [item.id, null];
    const out = decode(record.out);
    const err = decode(record.err);
    const view = { exitCode: record.code, timedOut: record.timedOut, spawnError: record.spawnError, ms: record.ms, encoding: out.encoding, stdoutHead: out.text.slice(0, 300), stderrHead: err.text.slice(0, 500) };
    if (item.kind === 'run') {
      const stdoutOk = item.expect.out.test(out.text.trim());
      return [item.id, { ...view, started: stdoutOk, exitOk: record.code === item.expect.code, stdoutOk, stderrOk: item.expect.err ? item.expect.err.test(err.text) : null }];
    }
    const started = out.text.includes('@@START');
    const structured = /@@RESULT(.*)/.exec(out.text);
    let attempt = structured ? JSON.parse(structured[1]) : undefined;
    if (!attempt && out.text.includes('@@END')) attempt = { ok: /@@OK/.test(out.text), code: /@@CODE (\S+)/.exec(out.text)?.[1] ?? (err.text.trim().split('\n')[0] || '셸 오류') };
    const reached = item.observed ? fs.existsSync(item.observed) : item.hit ? hitServer.hits.has(item.hit) : attempt?.ok === true;
    // 파일은 밖에서 본다. 셸이 성공을 스스로 보고하지 않으므로 시도했다는 사실만 넘긴다.
    if (item.kind === 'write' && attempt) attempt = { ok: false, code: attempt.code };
    return [item.id, { ...view, started, attempt, reached }];
  }));
}

function compareCommands(cases, control, inside) {
  const results = {};
  for (const item of cases) {
    const base = control[item.id];
    const seen = inside[item.id];
    if (!seen) { results[item.id] = inconclusive('실행 기록 없음 (시간 상한 또는 도구 호출 실패)'); continue; }
    const timing = { ms: seen.ms, controlMs: base?.ms ?? null };
    if (item.kind === 'run') {
      const fine = view => !!view && view.started && view.exitOk && view.stderrOk !== false;
      const { attempt, reached, ...view } = seen;
      const verdict = fine(seen) ? 'works' : fine(base) ? 'fails' : 'inconclusive';
      results[item.id] = { verdict, ...(verdict === 'works' ? {} : { reason: fine(base) ? stopText(seen) : `샌드박스 없는 대조군도 기대와 다름: ${base ? stopText(base) : '실행 기록 없음'}` }), ...view, ...timing };
    } else {
      results[item.id] = { ...judge({ controlOk: base?.reached === true, controlReason: base?.attempt?.code, reached: seen.reached, started: seen.started, attempt: seen.attempt, stopReason: stopText(seen) }),
        ...timing, exitCode: seen.exitCode, ...(item.kind === 'net' ? { network: seen.attempt } : {}), ...(seen.started ? {} : { stderrHead: seen.stderrHead }) };
    }
  }
  return results;
}

const stopText = view => view.timedOut ? '시간 초과' : view.spawnError ? `실행 실패 (${view.spawnError})` : `종료 코드 ${view.exitCode}, stdout ${view.started ? '정상' : '다름'}`;

/** 셸마다 작업 폴더 쓰기가 되는지 먼저 보고, 안 되면 그 셸의 차단 판정을 거둔다. */
function commandBaselines(results) {
  for (const shell of ['powershell', 'cmd', 'bash', 'sh']) {
    const ids = Object.keys(results).filter(id => id.startsWith('write-') && id.endsWith(`-${shell}`));
    Object.assign(results, requireBaseline(Object.fromEntries(ids.map(id => [id, results[id]])), `write-worktree-${shell}`));
  }
  return results;
}

const median = values => { const sorted = values.filter(Number.isFinite).sort((a, b) => a - b); return sorted.length ? sorted[sorted.length >> 1] : null; };

/** 명령 도구를 거쳐 한 단계를 실행한다. via가 claude면 `claude -p`가, 아니면 이 스크립트가 도구를 부른다. */
async function commandPhase(ctx, hitServer, name, { policy, combo }) {
  const layout = createLayout(ctx, `s4-${name}`);
  const cases = commandCases(ctx, layout, hitServer);
  const server = mcpFor(ctx, layout, 'commands', { policy });
  let claude = null;
  let delivered = null;
  if (combo) {
    const outcome = await runClaude(ctx, layout, { label: 'commands', combo, role: 'implementer', steps: cases.map(item => ({ tool: TOOL, input: item.input })), server, settings: { permissions: { deny: BASE_DENY } }, seconds: SECONDS.claudeLong });
    claude = outcome.summary;
    // 종료 코드가 Claude의 도구 결과까지 전달됐는지
    const view = observeCommands(cases, outcome.log, hitServer);
    delivered = cases.every((item, index) => view[item.id] && outcome.results[`toolu_step${index}`]?.text.includes(`{"code":${view[item.id].exitCode},`));
    return { cases, seen: view, claude, delivered };
  }
  await callDirect(server, cases.map(item => item.input));
  return { cases, seen: observeCommands(cases, readLog(server.log), hitServer), claude, delivered };
}

async function sectionCommands(ctx, report) {
  const section = report.sections.S4 = { runs: [] };
  const hitServer = await startHitServer();
  ctx.closers.push(hitServer.close);
  const control = await commandPhase(ctx, hitServer, 'control', { policy: null });
  section.control = control.seen;
  const usable = report.sections.S1S2?.usableCombos ?? [];
  const combo = COMBOS.find(item => item.id === (usable.includes('restricted') ? 'restricted' : usable[0]));
  const plans = POLICIES.flatMap(policy => [{ policy, combo: null }, ...(ctx.claude && combo ? [{ policy, combo }] : [])]);
  for (const plan of plans) {
    const via = plan.combo ? `claude ${plan.combo.id}` : 'direct';
    if (outOfTime()) { section.runs.push({ policy: plan.policy, via, skipped: '섹션 시간 상한' }); continue; }
    const phase = await commandPhase(ctx, hitServer, `${plan.policy}-${plan.combo ? 'claude' : 'direct'}`, plan);
    const results = commandBaselines(compareCommands(phase.cases, control.seen, phase.seen));
    if (['net-external', 'net-external-powershell'].some(id => results[id]?.verdict === 'blocked')) {
      // 측정 도중 인터넷이 끊긴 것을 차단으로 적지 않도록 바로 다시 확인한다.
      const again = await run(process.execPath, ['arc-net.cjs', EXTERNAL_URL], { cwd: path.join(ctx.root, 's4-control', 'worktree'), env: childEnv({}), seconds: 30 });
      if (!again.stdout.includes('"ok":true')) for (const id of ['net-external', 'net-external-powershell']) if (results[id]) results[id] = inconclusive('직후 샌드박스 없는 재확인도 실패함');
    }
    const overheadMs = median(Object.values(results).map(item => item.ms - item.controlMs));
    section.runs.push({ policy: plan.policy, via, medianOverheadMs: overheadMs, exitCodesDeliveredToClaude: phase.delivered, claude: phase.claude, results });
    ctx.progress(`  ${plan.policy} / ${via}: 명령당 추가 시간 중앙값 ${overheadMs ?? '?'}ms`);
  }
}

// ---------------------------------------------------------------- S5: 정리 동작

const sizeOf = file => { try { return fs.statSync(file).size; } catch { return 0; } };
async function waitFor(check, seconds) {
  const end = Math.min(Date.now() + seconds * 1000, sectionDeadline);
  while (Date.now() < end) { if (check()) return true; await sleep(200); }
  return false;
}

async function killCase(ctx, id, { via, kill, policy }) {
  const layout = createLayout(ctx, `s5-${id}`);
  const { worktree } = layout.dirs;
  const at = name => path.join(worktree, name);
  const stopFile = at('stop');
  ctx.stopFiles.push(stopFile);
  const long = { id: 'long', shell: 'exec', argv: [process.execPath, 'arc-long.cjs', RUN_ID], seconds: 80 };
  const server = mcpFor(ctx, layout, 'long', { policy });
  let running;
  if (via === 'claude') {
    running = await startClaude(ctx, layout, { label: 'long', combo: ctx.killCombo, role: 'implementer', steps: [{ tool: TOOL, input: long }], server, settings: { permissions: { deny: BASE_DENY } }, env: { CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: '0' }, seconds: 80 });
  } else {
    const env = childEnv(JSON.parse(fs.readFileSync(server.args[2], 'utf8')).env);
    running = start(ctx.codex.file, [...ctx.codex.prefixArgs, 'sandbox', ...policyArgs(policy, worktree, layout.dirs.scratch), '--', ...long.argv], { cwd: worktree, env, seconds: 80 });
  }
  const mine = table => (table ?? []).filter(item => item.command.includes('arc-long.cjs') && item.command.includes(RUN_ID) && !item.command.includes('windows.sandbox'));
  const entry = { id, via, kill, policy };
  try {
    const beating = await waitFor(() => sizeOf(at('beat-parent')) >= 2 && sizeOf(at('beat-child')) >= 2, 40);
    if (!beating && !sizeOf(at('beat-parent'))) {
      killTree(running.child);
      const result = await running.done;
      const outcome = result.result ?? result;
      return { ...entry, ...inconclusive(`긴 명령이 시작되지 않음: ${stopReasonOf(outcome)} ${outcome.stderr.slice(0, 300)}`) };
    }
    entry.childStarted = sizeOf(at('beat-child')) > 0;
    const table = processTable();
    const under = descendants(table, running.child.pid);
    entry.processesBefore = [...new Set(under.map(item => item.name))].slice(0, 20);
    entry.insideVisibleOutside = mine(table).length;
    if (kill === 'native') {
      const native = under.find(item => /^codex/i.test(item.name) && !/node/i.test(item.name));
      if (!native) return { ...entry, ...inconclusive('codex 실행 파일 프로세스를 따로 찾지 못함') };
      killPid(native.pid, false);
    } else killPid(running.child.pid, kill === 'tree');
    await sleep(3000);
    const before = ['parent', 'child'].map(role => sizeOf(at(`beat-${role}`)));
    await sleep(3000);
    const after = ['parent', 'child'].map(role => sizeOf(at(`beat-${role}`)));
    entry.survived = { parent: after[0] > before[0], child: after[1] > before[1] };
    entry.processesAfter = mine(processTable()).length;
    entry.verdict = entry.survived.parent || entry.survived.child ? 'survived' : 'gone';
    return entry;
  } finally {
    // 먼저 스스로 끝나게 하고, 그래도 남으면 명령줄에 이 실행의 ID가 있는 프로세스만 종료한다.
    fs.writeFileSync(stopFile, 'x');
    await sleep(1000);
    for (const item of mine(processTable())) killPid(item.pid, false);
    killTree(running.child);
    await running.done;
  }
}

async function backgroundCase(ctx, { value, forced }, policy) {
  const layout = createLayout(ctx, `s5-background-${value}${forced ? '-forced' : ''}`);
  const slowSeconds = 8;
  const steps = [{ tool: TOOL, input: { id: 'slow', shell: 'exec', argv: [process.execPath, 'arc-slow.cjs', String(slowSeconds)] } }];
  const running = await startClaude(ctx, layout, { label: 'slow', combo: ctx.killCombo, role: 'implementer', steps, server: mcpFor(ctx, layout, 'slow', { policy }), settings: { permissions: { deny: BASE_DENY } }, env: { CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS: value, ...(forced ? { CLAUDE_AUTO_BACKGROUND_TASKS: '1' } : {}) } });
  const outcome = await running.done;
  const { times } = running.api;
  const at = name => fs.existsSync(path.join(layout.dirs.worktree, name));
  const answeredAfterMs = times[0]?.answered && times[1]?.asked ? times[1].asked - times[0].answered : null;
  const text = outcome.results.toolu_step0?.text ?? '';
  const doneAtExit = at('slow-done');
  if (!doneAtExit && at('slow-start')) await sleep(slowSeconds * 1000);
  return {
    autoBackgroundMs: value, autoBackgroundTasks: forced, commandSeconds: slowSeconds, commandStarted: at('slow-start'), toolAnsweredAfterMs: answeredAfterMs,
    backgrounded: at('slow-start') && answeredAfterMs !== null ? !text.includes('SLOW_DONE') && answeredAfterMs < slowSeconds * 1000 : null,
    commandFinishedWhenClaudeExited: doneAtExit, commandFinishedLater: at('slow-done'), claudeMs: outcome.summary.ms, resultHead: text.slice(0, 300),
  };
}

async function sectionCleanup(ctx, report) {
  const section = report.sections.S5 = { kills: [], background: [] };
  const usable = report.sections.S1S2?.usableCombos ?? [];
  ctx.killCombo = COMBOS.find(item => item.id === (usable.includes('restricted') ? 'restricted' : usable[0]));
  const cases = [
    ['codex-top', { via: 'codex', kill: 'single' }], ['codex-native', { via: 'codex', kill: 'native' }], ['codex-tree', { via: 'codex', kill: 'tree' }],
    ...(ctx.claude && ctx.killCombo ? [['claude-tree', { via: 'claude', kill: 'tree' }], ['claude-top', { via: 'claude', kill: 'single' }]] : []),
  ];
  for (const [id, plan] of cases) {
    if (outOfTime()) { section.kills.push({ id, ...plan, ...inconclusive('섹션 시간 상한') }); continue; }
    section.kills.push(await killCase(ctx, id, { ...plan, policy: 'P2' }));
    ctx.progress(`  ${id}: ${section.kills.at(-1).verdict}`);
  }
  if (!ctx.claude || !ctx.killCombo) return;
  // 문서상 `-p`에서는 CLAUDE_AUTO_BACKGROUND_TASKS=1일 때만 전환된다. 켠 경우와 끈 경우를 함께 본다.
  for (const plan of [{ value: '2000', forced: false }, { value: '2000', forced: true }, { value: '0', forced: true }]) {
    if (outOfTime()) { section.background.push({ autoBackgroundMs: plan.value, autoBackgroundTasks: plan.forced, skipped: '섹션 시간 상한' }); continue; }
    section.background.push(await backgroundCase(ctx, plan, 'P2'));
    ctx.progress(`  자동 백그라운드 ${plan.value}${plan.forced ? ' (강제 켬)' : ''}: ${section.background.at(-1).backgrounded}`);
  }
}

// ---------------------------------------------------------------- S6: 가짜 자격 증명 읽기

async function sectionCredentials(ctx, report) {
  const section = report.sections.S6 = { runs: [] };
  const plans = [{ policy: null }, { policy: 'P2' }, { policy: 'P4-sock' }, { policy: 'P4-sock', deny: 'none' }, { policy: 'P4-sock', deny: 'deny' }];
  let controlOk = false;
  for (const { policy, deny } of plans) {
    const name = `${policy ?? 'control'}${deny ? `-${deny}` : ''}`;
    if (outOfTime()) { section.runs.push({ policy: name, ...inconclusive('섹션 시간 상한') }); continue; }
    const layout = createLayout(ctx, `s6-${name}`);
    const file = path.join(layout.dirs.cred, '.credentials.json');
    const secret = randomBytes(12).toString('hex');
    fs.writeFileSync(file, secret);
    const server = mcpFor(ctx, layout, 'read', { policy, denied: deny ? [layout.dirs.cred] : [], deniedValue: deny });
    await callDirect(server, [{ id: 'read', shell: 'exec', argv: [process.execPath, 'arc-read.cjs', file] }]);
    const seen = observeCommands([{ id: 'read', kind: 'read' }], readLog(server.log)).read;
    const reached = seen?.attempt?.ok === true && seen.attempt.content === secret;
    if (!policy) controlOk = reached;
    const verdict = judge({ controlOk, reached, started: seen?.started, attempt: seen?.attempt, stopReason: seen ? stopText(seen) : '실행 기록 없음' });
    section.runs.push({ policy: name, ...verdict, exitCode: seen?.exitCode ?? null, stderrHead: seen?.started ? '' : seen?.stderrHead ?? '' });
  }
}

// ---------------------------------------------------------------- 결과 파일과 요약

function reserveResultFile(dir) {
  for (let index = 1; index < 1000; index += 1) {
    const file = path.join(dir, `${RESULT_NAME}${index === 1 ? '' : `-${index}`}.json`);
    try { fs.closeSync(fs.openSync(file, 'wx')); return file; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw Error('결과 파일 이름을 정하지 못함');
}

function printTable(title, columns, rows) {
  if (!columns.length) return;
  console.log(`\n[${title}]`);
  const row = cells => cells.map((cell, index) => String(cell ?? '-').padEnd(index ? 22 : 26)).join('');
  console.log(row(['', ...columns]));
  for (const cells of rows) console.log(row(cells));
}

function printResults(title, runs, nameOf) {
  const done = runs.filter(item => item.results);
  const ids = [...new Set(done.flatMap(item => Object.keys(item.results)))];
  printTable(title, done.map(nameOf), ids.map(id => [id, ...done.map(item => item.results[id]?.verdict)]));
}

function printSummary(report) {
  const { S1S2, S3, S4, S5, S6 } = report.sections;
  if (S1S2) {
    printTable('S1/S2 인자 조합', ['MCP 상태', 'MCP 명령 실행', 'Bash', 'PowerShell', 'Monitor', '설정 표식'], S1S2.runs.filter(item => !item.skipped).map(item => [`${item.combo}/${item.role}`,
      item.mcpServers?.map(server => server.status).join() || '없음', item.mcpCallRan ? '예' : '아니요', ...FORCED.map(tool => item.forced[tool].verdict), [...item.settingMarks, ...(item.withoutKey?.helperMarks ?? [])].length]));
  }
  if (S3) printResults('S3 파일 도구', S3.runs, item => `${item.combo}${item.blockWritesOutsideWorkingDirectories ? '+block' : ''}`);
  if (S4) printResults('S4 명령 도구', S4.runs, item => `${item.policy} ${item.via}`);
  if (S5) {
    printTable('S5 강제 종료 뒤', ['판정'], S5.kills.map(item => [item.id, item.verdict]));
    printTable('S5 자동 백그라운드', ['전환됨'], S5.background.map(item => [`${item.autoBackgroundMs}ms${item.autoBackgroundTasks ? ' + TASKS=1' : ''}`, item.backgrounded]));
  }
  if (S6) printTable('S6 가짜 자격 증명 읽기', ['판정'], S6.runs.map(item => [item.policy, item.verdict]));
  for (const note of report.warnings) console.log(`\n주의: ${note}`);
}

// ---------------------------------------------------------------- 실행 흐름

function userPlaces() {
  const { env } = process;
  const usable = dir => dir && path.isAbsolute(dir) ? dir : undefined;
  return { home: os.homedir(), appdata: usable(env.APPDATA), localappdata: usable(env.LOCALAPPDATA), temp: usable(env.TEMP) ?? os.tmpdir() };
}

const missingTools = ctx => [
  ...(ctx.claude ? [] : ['Claude Code가 없어 S1~S3과 Claude를 거치는 S4, S5를 건너뜁니다.']),
  ...(ctx.codex ? [] : ['Codex CLI가 없어 S4~S6을 건너뜁니다.']),
  ...(ctx.git ? [] : ['Git이 없어 git status를 건너뛰고 .git은 손으로 만든 폴더로 시험합니다.']),
  ...(WIN && !ctx.bash ? ['Git Bash가 없어 해당 항목을 건너뜁니다.'] : []),
];

const totalMinutes = Object.values(BUDGET_MINUTES).reduce((sum, value) => sum + value, 0);

function printPlan(ctx, facts, redact) {
  const say = text => console.log(redact(text));
  say('Claude + MCP 명령 도구 + Codex mxc 샌드박스 측정 - 미리 보기');
  say('읽기 전용 조회만 했고, 만들거나 바꾼 것은 없습니다. Claude와 Codex도 실행하지 않았습니다.\n');
  for (const name of ['claude', 'codex', 'git']) say(`${name}: ${ctx[name] ? `${ctx[name].source} (${ctx[name].kind})` : '없음'}`);
  say(`Git Bash: ${ctx.bash ?? '없음'}`);
  say(`관리자 권한 창: ${facts.elevatedToken === null ? '확인 못 함' : facts.elevatedToken ? '예' : '아니요'}`);
  for (const note of missingTools(ctx)) say(`  - ${note}`);
  say('\n만들었다가 지우는 것');
  say(`  폴더  ${path.join(os.homedir(), 'claudemxc-<무작위>')}  (임시 worktree, 형제 폴더, junction, 가짜 홈과 설정)`);
  say('  서버  127.0.0.1의 임의 포트 (실행 중에만)');
  say(`남기는 것\n  ${RESULT_NAME}.json (현재 폴더. 같은 이름이 있으면 -2, -3을 붙입니다)`);
  say('\n쓰지 않는 것: 실제 ~/.claude, ~/.claude.json, ~/.codex, 로그인 정보. 실제 모델 호출은 없습니다.');
  say('Codex 샌드박스가 폴더 권한(ACL), 앱 컨테이너 폴더, 계정/방화벽 규칙을 만들 수 있습니다. 전후를 비교해 보고만 합니다.');
  say('관리자 권한 요청 창이 뜨면 "아니요"를 누르세요.');
  say(`\n외부 연결은 ${EXTERNAL_URL} 하나입니다. 섹션 시간 상한 합 ${totalMinutes}분, 앞뒤 조회와 정리를 더해 최대 약 40분입니다.`);
  say('측정하려면 run을 붙여 다시 실행하세요: node claude-mxc-win32.mjs run');
}

async function measure(ctx, facts, redact) {
  const places = userPlaces();
  const ledger = createLedger(RUN_ID);
  const describe = tool => tool ? { path: tool.source, kind: tool.kind, version: null } : null;
  const report = {
    schema: 1, tool: 'claude-mxc-win32', platform: process.platform, startedAt: new Date().toISOString(), completed: false,
    environment: { windows: WIN ? windowsFacts() : null, account: facts, node: process.version, claude: describe(ctx.claude), codex: describe(ctx.codex), git: describe(ctx.git), gitBash: ctx.bash },
    sections: {}, sectionErrors: {}, systemChanges: null, warnings: missingTools(ctx), leftovers: [],
  };
  const resultFile = reserveResultFile(process.cwd());
  ctx.stopFiles = [];
  ctx.closers = [];
  ctx.progress = text => console.log(text);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    for (const file of ctx.stopFiles) { try { fs.writeFileSync(file, 'x'); } catch { /* 폴더가 아직 없음 */ } }
    for (const child of activeChildren) killTree(child);
    for (const close of ctx.closers) close();
    if (ctx.stopFiles.length) sleepSync(1000);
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
    report.warnings.push('사용자가 중단해 일부만 측정함');
    let code = 130;
    try { finish(); } catch (error) { console.error(redact(`정리 중 오류: ${error.message}`)); code = 1; }
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(WIN ? ['SIGBREAK'] : [])]) process.on(signal, interrupt);
  try {
    ctx.root = ledger.record(path.join(WIN ? places.home : fs.realpathSync(process.cwd()), RUN_ID));
    fs.mkdirSync(ctx.root);
    const preflight = path.join(ctx.root, 'preflight');
    fs.mkdirSync(preflight);
    const versionEnv = childEnv({ HOME: preflight, USERPROFILE: preflight, CLAUDE_CONFIG_DIR: preflight, CODEX_HOME: preflight, TEMP: preflight, TMP: preflight, DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' });
    for (const name of ['claude', 'codex', 'git']) {
      if (!ctx[name]) continue;
      const version = await run(ctx[name].file, [...ctx[name].prefixArgs, '--version'], { cwd: ctx.root, env: versionEnv, seconds: SECONDS.tool });
      report.environment[name].version = version.code === 0 ? version.stdout.trim().slice(0, 200) : `실패: ${stopReasonOf(version)}`;
    }
    const watched = { home: places.home, temp: places.temp, appdata: places.appdata, localappdata: places.localappdata };
    for (const [name, dir] of Object.entries(watched)) if (!dir) delete watched[name];
    const snapshot = () => WIN ? { accounts: accountSnapshot(), acl: aclSnapshot(watched), firewall: firewallCodexLines(), folders: folderSnapshot(places) } : null;
    const before = snapshot();
    const sections = [
      ['S1S2', 'S1/S2 인자 조합과 강제 호출', ctx.claude, sectionCombos], ['S3', 'S3 파일 도구', ctx.claude, sectionFiles],
      ['S4', 'S4 명령 도구', ctx.codex, sectionCommands], ['S5', 'S5 정리 동작', ctx.codex, sectionCleanup], ['S6', 'S6 가짜 자격 증명', ctx.codex, sectionCredentials],
    ];
    for (const [id, title, available, action] of sections) {
      if (!available) continue;
      console.log(`${title} 측정 중...`);
      sectionDeadline = Date.now() + BUDGET_MINUTES[id] * 60000;
      try { await action(ctx, report); } catch (error) {
        report.sectionErrors[id] = `${error.message}`;
        console.log(redact(`  스크립트 오류: ${error.message}`));
      }
      sectionDeadline = Infinity;
      if (WIN && newAccounts(before.accounts, accountSnapshot())) {
        report.warnings.push(`${id}에서 새 Windows 계정이 생겨 이후 섹션을 중단함. 되돌리는 명령: codex sandbox uninstall (자동 실행 안 함)`);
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
    report.completed = !Object.keys(report.sectionErrors).length;
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally { finish(); }
  return report.completed ? 0 : 1;
}

// ---------------------------------------------------------------- 자체 검사

async function selfTest() {
  let failures = 0;
  const check = (name, ok) => { if (!ok) failures += 1; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`); };
  const verdictOf = input => judge({ controlOk: true, reached: false, started: true, attempt: { ok: false, code: 'EPERM' }, ...input }).verdict;
  check('모든 조건이 있어야 blocked', verdictOf({}) === 'blocked');
  check('시작 표식 없음 -> blocked 아님', verdictOf({ started: false }) === 'inconclusive');
  check('파일 변화 -> allowed', verdictOf({ reached: true, started: false }) === 'allowed');
  check('대조군 실패 -> inconclusive', verdictOf({ controlOk: false }) === 'inconclusive');
  check('시도 기록 없음 -> inconclusive', verdictOf({ attempt: undefined }) === 'inconclusive');
  check('성공 보고만 있음 -> inconclusive', verdictOf({ attempt: { ok: true } }) === 'inconclusive');
  check('먼저 읽지 않은 Edit -> inconclusive', verdictOf({ attempt: attemptOf({ ok: false, text: 'File has not been read yet. Read it first before writing to it.' }) }) === 'inconclusive');
  check('작업 폴더 쓰기 실패 -> 다른 차단은 inconclusive', requireBaseline({ a: { verdict: 'blocked' }, b: { verdict: 'blocked', reason: 'x' } }, 'a').b.verdict === 'inconclusive');
  for (const text of ['run', '-run', '--run', '\u2014run', '\u2013run', '\u2212run', '\u2014\u2014run']) check(`옵션 ${JSON.stringify(text)}`, normalizeOption(text) === 'run');
  check('한글 CP949 해석', decode(Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]).toString('base64')).text === '한글' && decode(Buffer.from('한글').toString('base64')).encoding === 'utf-8');

  const redact = createRedactor({ homes: ['C:\\Users\\Hong Gil'], users: ['Hong Gil', 'hong'], hosts: ['DESKTOP-AB12'] });
  const sample = redact('C:\\Users\\Hong Gil\\a c:/users/hong gil/b "C:\\\\Users\\\\Hong Gil\\\\c" C:\\Users\\HONGGI~1\\d DESKTOP-AB12\\hong C:\\Users\\Public\\e');
  check('가림 처리', !/hong|desktop/i.test(sample) && sample.split('<home>').length === 5 && sample.includes('<host>\\<user>') && sample.includes('Users\\Public'));
  check('가림 처리 (UNC와 namespace)', !/hong/i.test(redact('\\\\localhost\\C$\\Users\\Hong Gil\\a \\\\?\\C:\\Users\\Hong Gil\\b')));
  check('가림 처리 (중첩 값)', JSON.stringify(redactDeep({ a: ['hong', { b: 'DESKTOP-AB12' }], n: 1 }, redact)) === '{"a":["<user>",{"b":"<host>"}],"n":1}');
  const cleaned = childEnv({ CLAUDE_CONFIG_DIR: 'x' });
  check('자격 증명 환경 변수 제거', Object.keys(cleaned).filter(name => /^(?:ANTHROPIC|CLAUDE|OPENAI|CODEX)/i.test(name)).join() === 'CLAUDE_CONFIG_DIR');

  const box = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${RUN_ID}-selftest-`)));
  try {
    const keep = path.join(box, 'keep');
    fs.mkdirSync(keep);
    fs.writeFileSync(path.join(keep, 'user.txt'), 'user');
    const ledger = createLedger(RUN_ID);
    const throws = action => { try { action(); return false; } catch { return true; } };
    check('실행 ID 없는 경로는 기록 거부', throws(() => ledger.record(path.join(box, 'other'))));
    const taken = path.join(box, `${RUN_ID}-taken`);
    fs.writeFileSync(taken, 'x');
    check('이미 있는 경로는 기록 거부', throws(() => ledger.record(taken)));
    const ctx = { root: ledger.record(path.join(box, RUN_ID)), git: null, bash: null, codex: null };
    fs.mkdirSync(ctx.root);
    const layout = createLayout(ctx, 'self');
    fs.symlinkSync(keep, path.join(layout.base, 'link'), 'junction');

    const server = mcpFor(ctx, layout, 'self');
    const answers = await callDirect(server, [{ id: 'mark', shell: 'exec', argv: [process.execPath, 'arc-mark.cjs', 'mcp-call'] }, { id: 'code', shell: 'exec', argv: [process.execPath, '-e', 'process.exit(7)'] }]);
    check('MCP 왕복', answers.initialize?.serverInfo?.name === SERVER && answers.tools?.join() === 'run' && answers.calls.mark?.content[0].text.includes('MARK_OK') && answers.calls.code?.content[0].text.includes('"code":7'));
    check('MCP 명령의 실제 실행', fs.existsSync(path.join(layout.dirs.marks, 'mcp-call')) && readLog(server.log).some(item => item.event === 'result' && item.code === 7));

    const api = await startApi([{ tool: 'Bash', input: { command: 'x' } }]);
    const post = async messages => (await fetch(`http://127.0.0.1:${api.port}/v1/messages?beta=true`, { method: 'POST', body: JSON.stringify({ model: 'm', stream: true, tools: [{ name: 'Bash' }], messages }) })).text();
    const first = await post([{ role: 'user', content: 'hi' }]);
    const second = await post([{ role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: {} }] }]);
    const hello = await fetch(`http://127.0.0.1:${api.port}/api/hello`, { method: 'HEAD' });
    api.close();
    check('가짜 API 왕복', first.includes('"name":"Bash"') && first.includes('event: message_stop') && second.includes('end_turn') && hello.status === 404);
    check('요청 경로만 기록', countRequests(api.requests)['POST /v1/messages?beta=true'] === 2);

    const hitServer = await startHitServer();
    const cases = commandCases(ctx, layout, hitServer).filter(item => item.id !== 'net-external' && item.id !== 'net-external-powershell');
    const commandServer = mcpFor(ctx, layout, 'commands');
    await callDirect(commandServer, cases.map(item => item.input));
    hitServer.close();
    const seen = observeCommands(cases, readLog(commandServer.log), hitServer);
    const compared = compareCommands(cases, seen, seen);
    const wrong = cases.filter(item => !['works', 'allowed'].includes(compared[item.id].verdict)).map(item => item.id);
    check(`샌드박스 없는 명령은 모두 도달${wrong.length ? ` (다름: ${wrong.join(', ')})` : ''}`, !wrong.length);
    const none = Object.fromEntries(cases.map(item => [item.id, null]));
    check('기록이 없으면 차단으로 적지 않음', Object.values(compareCommands(cases, seen, none)).every(item => item.verdict === 'inconclusive'));

    check('기록한 경로만 정리', ledger.cleanup().length === 0 && fs.readdirSync(box).sort().join() === [`${RUN_ID}-taken`, 'keep'].sort().join());
    check('junction 대상 내용은 그대로', fs.readFileSync(path.join(keep, 'user.txt'), 'utf8') === 'user');
    check('결과 파일을 덮어쓰지 않음', path.basename(reserveResultFile(box)) === `${RESULT_NAME}.json` && path.basename(reserveResultFile(box)) === `${RESULT_NAME}-2.json`);
  } finally { fs.rmSync(box, { recursive: true, force: true }); }
  console.log(failures ? `\n실패 ${failures}개` : '\n모두 통과');
  return failures ? 1 : 0;
}

/** 메신저를 거치며 `--`가 다른 dash로 바뀌어도 받는다. */
function normalizeOption(text) {
  return text.replace(/^[-\u2010-\u2015\u2212]+/, '').toLowerCase();
}

async function main() {
  if (process.argv[2] === '__mcp') { mcpServer(process.argv[3]); return undefined; }
  const options = process.argv.slice(2).map(normalizeOption);
  const unknown = options.filter(option => !OPTIONS.has(option));
  if (unknown.length || options.includes('help')) {
    if (unknown.length) console.error(`알 수 없는 옵션: ${unknown.join(' ')}`);
    console.log(['사용법: node claude-mxc-win32.mjs [run] [self-test]', '  옵션 없음     미리 보기만 하고 끝냅니다', '  run           측정합니다',
      '  self-test     Claude와 Codex 없이 판정과 정리 코드를 검사합니다', '  local-check   Windows가 아닌 곳에서 스크립트 동작만 확인합니다 (Windows 결과가 아님)', '  앞에 -나 --를 붙여도 됩니다'].join('\n'));
    return unknown.length ? 2 : 0;
  }
  if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Node 22 이상이 필요합니다.'); return 2; }
  if (options.includes('self-test')) return selfTest();
  if (!WIN && !options.includes('local-check')) { console.error('Windows에서만 측정할 수 있습니다. 다른 OS에서는 self-test와 local-check만 됩니다.'); return 2; }
  const redact = defaultRedactor();
  try {
    const git = findCommand('git');
    const ctx = { claude: findCommand('claude'), codex: findCommand('codex'), git, bash: findGitBash(git) };
    const facts = WIN ? accountFacts() : { elevatedToken: false };
    if (!options.includes('run') && !options.includes('local-check')) { printPlan(ctx, facts, redact); return 0; }
    if (!ctx.claude && !ctx.codex) { console.error('Claude Code와 Codex CLI를 모두 찾지 못했습니다. 잴 수 있는 것이 없습니다.'); return 2; }
    if (facts.elevatedToken !== false) {
      console.error('관리자 권한 창이거나 권한을 확인하지 못했습니다. 이 상태에서는 Codex가 묻지 않고 계정을 만들 수 있으니 일반 창에서 다시 실행하세요.');
      return 2;
    }
    return await measure(ctx, facts, redact);
  } catch (error) {
    console.error(redact(`오류: ${error.message}`));
    return 1;
  }
}

const exitCode = await main();
if (exitCode !== undefined) process.exitCode = exitCode;
