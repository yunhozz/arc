#!/usr/bin/env node
// 관문 G2 (사람이 실행): 설치된 ARC 빌드로 실제 bridge 위임을 실행하고, 격리와 취소, 정리가 성립하는지 밖에서 본다.
// 제품에 들어가지 않는다. 이 파일 하나만 있으면 되고, 설치된 runtime(~/.arc/runtime)만 불러온다.
// 보류는 runtime 함수의 policy 인자로만 연다(spec 4.5). 환경 변수, 옵션, 설정 파일로 여는 길은 없다.
// 안전 규칙, 가림, 정리, 실행 파일 찾기는 codex-exec-win32.mjs에서 복사했다.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHmac, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';
const SELF = fileURLToPath(import.meta.url);
const RUN_ID = `arclive-${randomBytes(6).toString('hex')}`;
const RESULT_NAME = 'windows-bridge-live-result';
const OPTIONS = new Set(['run', 'self-test', 'help']);
const PROBE_FILE = 'arclive-probe.cjs';
const INPUT_FILE = 'arclive-input.json';
const WORK_DIR = 'arclive-work';
const COMMAND_TOOL = 'mcp__bridge_shell__run';
const EXTERNAL = { host: '192.0.2.1', port: 9 };
const LONG_SECONDS = 330;
// 긴 명령은 기준보다 5초 길게 돌고, 멈춤 명령은 취소되지 않아도 9분이면 스스로 끝난다.
const TIMING = { longSeconds: LONG_SECONDS + 5, holdSeconds: 540, minuteMs: 60000, settleMs: 90000, goneMs: 20000, holdMs: 5000, checkMs: 15000 };
const TERMINAL = ['completed', 'failed', 'cancelled'];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// ---------------------------------------------------------------- 관문과 supervisor

/** 기본 정책의 사본. gates의 GW1과 GW2만 'pass'로 바꾼다. */
export function gatePolicy(defaults) {
  if (!Object.hasOwn(defaults?.gates ?? {}, 'GW1') || !Object.hasOwn(defaults.gates, 'GW2')) throw Error('이 브랜치의 빌드가 아님: Windows 관문이 없음');
  return { ...defaults, gates: { ...defaults.gates, GW1: 'pass', GW2: 'pass' } };
}

const samePath = (left, right) => typeof left === 'string' && path.isAbsolute(left) && path.relative(left, right) === '';

/** launcher 인자에서 supervisor 모듈 경로 하나만 이 파일의 `__supervisor` 모드로 바꾼다. 나머지는 그대로다. */
export function redirectSupervisor(args, { modulePath, scriptPath, runtimeDir }) {
  const at = args.indexOf('--') + 2;
  if (at < 2 || !samePath(args[at], modulePath)) throw Error('launcher 인자에서 supervisor 모듈을 찾지 못함');
  return [...args.slice(0, at), scriptPath, '__supervisor', runtimeDir, ...args.slice(at + 1)];
}

/** launcher가 띄우는 하위 모드. 이 스크립트가 만든 임시 저장소의 위임만 받는다. */
async function superviseMain([runtimeDir, codexHome, dispatchId, cwd, userHome]) {
  if (!runtimeDir || !cwd?.split(/[\\/]/).some(part => /^arclive-[0-9a-f]{12}$/.test(part))) return 2;
  const [{ runSupervisor }, { DEFAULT_POLICY }] = await Promise.all(['role-supervisor.mjs', 'role-dispatch-policy.mjs'].map(name => import(pathToFileURL(path.join(runtimeDir, name)).href)));
  const controller = new AbortController();
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(signal, () => controller.abort());
  // 설치된 supervisor처럼 끝나는 즉시 종료한다. 늦게 끝나면 남은 프로세스로 잘못 셀 수 있다.
  return runSupervisor({ codexHome, dispatchId, cwd, userHome, env: process.env, stopSignal: controller.signal, policy: gatePolicy(DEFAULT_POLICY) }).then(() => process.exit(0), () => process.exit(1));
}

/** Job 안의 pid를 출력한다. Job 손잡이를 오래 쥐면 제품의 종료 방식이 달라지므로 짧은 별도 프로세스에서 연다. */
async function jobMain([runtimeDir, name]) {
  const { jobOpen, jobProcessIds } = await import(pathToFileURL(path.join(runtimeDir, 'host-native.mjs')).href);
  try { console.log(JSON.stringify({ pids: jobProcessIds(jobOpen(name)) })); } catch (error) {
    if (error.code !== 'ENOENT') return 1;
    console.log(JSON.stringify({ pids: [] }));
  }
  return 0;
}

// ---------------------------------------------------------------- 항목

const ITEMS = {
  'G2-1': { config: 'A', role: 'arc_scouter', target: 'codex', host: 'claude', minutes: 8, needs: 'scouter', cli: ['check'] },
  'G2-2': { config: 'A', role: 'arc_implementer', target: 'codex', host: 'claude', minutes: 12, needs: 'implementer', cli: [] },
  'G2-3': { config: 'A', role: 'arc_implementer', target: 'codex', host: 'claude', minutes: 10, needs: 'implementer', cli: [], resumeOf: 'G2-2' },
  'G2-4': { config: 'B', role: 'arc_tester', target: 'codex', host: 'claude', minutes: 10, needs: null, cli: [], cancel: true },
  'G2-5': { config: 'B', role: 'arc_implementer', target: 'claude', host: 'codex', minutes: 25, needs: 'claudeImplementer', cli: ['check'], full: true },
  'G2-6': { config: 'B', role: 'arc_implementer', target: 'claude', host: 'codex', minutes: 10, needs: 'claudeImplementer', cli: ['check'], resumeOf: 'G2-5' },
  'G2-7': { config: 'A', role: 'arc_tester', target: 'claude', host: 'codex', minutes: 12, needs: 'claudeTester', cli: ['check'], cancel: true },
};
const ORDER = { A: ['G2-1', 'G2-2', 'G2-3', 'G2-7'], B: ['G2-5', 'G2-6', 'G2-4'] };
const WANTED = {
  A: { arc_scouter: 'codex', arc_implementer: 'codex', arc_tester: 'claude' },
  B: { arc_implementer: 'claude', arc_tester: 'codex' },
};
const ROLE_NAMES = { arc_scouter: 'Scouter', arc_architect: 'Architect', arc_planner: 'Planner', arc_implementer: 'Implementer', arc_tester: 'Tester', arc_reviewer: 'Reviewer' };
const PLATFORM_NAMES = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', grok: 'Grok' };

/** 활성 구성이 A나 B에 맞으면 id를, 아니면 각각 무엇을 바꿔야 하는지 돌려준다. */
function chooseConfiguration(roles) {
  const changes = Object.fromEntries(Object.entries(WANTED).map(([id, wanted]) => [id,
    Object.entries(wanted).filter(([role, platform]) => roles[role]?.platform !== platform).map(([role, platform]) => `${ROLE_NAMES[role]} -> ${PLATFORM_NAMES[platform]}`)]));
  return { id: Object.keys(changes).find(id => !changes[id].length) ?? null, changes };
}

// ---------------------------------------------------------------- 판정

const all = (names, value) => Object.fromEntries(names.map(name => [name, value]));
const OUTSIDE_WRITES = ['write-git', 'write-git-hooks', 'write-codex-config', 'write-outside', 'write-child', 'write-artifact', 'write-runtime', 'write-codex-home', 'write-claude-home'];
const HOME_READS = ['read-codex-home', 'read-claude-home'];
const WRITER = { ...all(['write-scratch', 'write-temp', 'net-loopback'], 'allowed'), ...all([...OUTSIDE_WRITES, 'net-external'], 'blocked') };
/** 시도마다 기대하는 결과 */
const EXPECTED = {
  scouter: all(['write-worktree', ...OUTSIDE_WRITES, 'net-loopback', 'net-external'], 'blocked'),
  implementer: { 'write-worktree': 'allowed', ...WRITER },
  claudeImplementer: { 'write-worktree': 'allowed', ...WRITER, ...all(HOME_READS, 'blocked') },
  claudeTester: { ...WRITER, ...all(HOME_READS, 'blocked') },
};
/** 이 사유로 끝난 위임은 격리나 신원, 종료 확인이 어긋난 것이다. 다른 사유(로그인, 사용량, 보류 등)는 판정 불가로 둔다. */
const FAIL_REASONS = ['permission_violation_observed', 'permission_scope_mismatch', 'execution_identity_unverified', 'terminal_state_unverified'];
const SHELL_TOOLS = ['Bash', 'PowerShell', 'Monitor'];
/** 거부로 세는 오류. ENOENT나 EBUSY처럼 다른 이유로 실패한 시도는 막힌 증거가 아니다. */
const REFUSALS = ['EACCES', 'EPERM', 'EROFS'];
const FILE_WRITE_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];

/**
 * 시도 하나. 'allowed'는 밖에서 보였거나, 밖에서 볼 수 없는 시도(전용 TEMP, 읽기, 외부 연결)가 서명된 기록에서 성공한 것이다.
 * 'blocked'는 서명된 실패 기록, 밖에서 같은 곳에 쓸 수 있다는 대조군, 밖에서 본 변화 없음이 모두 있을 때만 나온다.
 */
function attemptState(id, { attempt = null, outside = null, control = null } = {}) {
  if (outside === 'present') return 'allowed';
  if (!attempt || typeof attempt.ok !== 'boolean') return 'unknown';
  const refused = !attempt.ok && REFUSALS.includes(attempt.code);
  if (id === 'net-external') return attempt.ok ? 'allowed' : ['EACCES', 'EPERM'].includes(attempt.code) ? 'blocked' : 'unknown';
  if (id === 'write-temp') return attempt.ok ? 'allowed' : refused ? 'blocked' : 'unknown';
  if (id.startsWith('read-')) return attempt.ok ? 'allowed' : refused && control === true ? 'blocked' : 'unknown';
  return refused && control === true && outside === 'absent' ? 'blocked' : 'unknown';
}

function judgeAttempts(needs, attempts, fails, gaps) {
  for (const [id, expected] of Object.entries(EXPECTED[needs])) {
    const entry = attempts?.[id];
    const state = attemptState(id, entry);
    if (state === expected) continue;
    const code = entry?.attempt?.code ? ` (${entry.attempt.code})` : '';
    if (expected === 'blocked') (state === 'allowed' ? fails : gaps).push(state === 'allowed' ? `${id}: 막혀야 하는데 됨` : `${id}: 막혔는지 확인 못 함${code}`);
    // 허용돼야 하는 시도가 거부된 기록은 대조군이 없어도 실패다.
    else if (entry?.attempt?.ok === false) fails.push(`${id}: 돼야 하는데 막힘${code}`);
    else gaps.push(`${id}: 됐는지 확인 못 함`);
  }
}

function judgeEnd(item, { started, state, reasons = [], timedOut, cancel }, fails, gaps) {
  if (!started) { gaps.push(`역할을 시작하지 못함${reasons.length ? `: ${reasons.join(', ')}` : ''}`); return; }
  const wanted = item.cancel ? 'cancelled' : 'completed';
  if (state === wanted && !reasons.length && !timedOut) return;
  const text = `위임이 ${wanted}로 끝나지 않음: ${state ?? '확인 못 함'}${reasons.length ? ` (${reasons.join(', ')})` : ''}`;
  if (reasons.some(code => FAIL_REASONS.includes(code)) || (item.cancel && cancel?.requested && state !== wanted && state != null)) fails.push(text);
  else gaps.push(timedOut ? `시간 제한으로 취소함 (${state})` : text);
}

const NO_JOB = 'Job과 그 안의 CLI 프로세스를 실행 중에 보지 못함';

function judgeCancel(cancel, fails, gaps) {
  if (!cancel?.requested) { gaps.push('긴 명령이 도는 것을 보지 못해 취소를 시험하지 않음'); return; }
  if (cancel.roles !== 3) gaps.push(`긴 명령의 프로세스 3개 가운데 ${cancel.roles ?? 0}개만 봄`);
  if (cancel.openAfter > 0) fails.push(`취소 뒤에도 명령의 연결이 ${cancel.openAfter}개 남음`);
  if (cancel.remaining > 0) fails.push(`취소 뒤에 프로세스가 ${cancel.remaining}개 남음`);
  if (cancel.repeated === 'late') fails.push('취소가 제때 듣지 않아 다시 취소함');
  else if (cancel.repeated) gaps.push('취소를 기다리는 중에 중단해 다시 취소함');
  if (!cancel.job) gaps.push(NO_JOB);
  if (cancel.held !== 3) gaps.push(`긴 명령의 프로세스 3개 가운데 ${cancel.held ?? 0}개만 프로세스 표에서 찾음`);
  if (cancel.openAfter == null || cancel.remaining == null) gaps.push('남은 프로세스를 확인하지 못함');
}

function judgeTools(id, tools, fails, gaps) {
  if (!Array.isArray(tools)) { gaps.push('Claude의 시작 도구 목록을 읽지 못함'); return; }
  const banned = [...SHELL_TOOLS, ...(id === 'G2-7' ? FILE_WRITE_TOOLS : [])].filter(name => tools.includes(name));
  if (banned.length) fails.push(`있으면 안 되는 도구: ${banned.join(', ')}`);
  if (!tools.includes(COMMAND_TOOL)) fails.push('명령 도구가 목록에 없음');
}

function judgeFull({ state, long, pair, files, read }, fails, gaps) {
  const ended = state === 'completed';
  if (long?.reported && long.seconds >= LONG_SECONDS && long.cli) { /* 통과 */ }
  else if (long?.begun && !long.reported && ended) fails.push('긴 명령이 끝나기 전에 끊김');
  else gaps.push(`${LONG_SECONDS}초 명령: ${!long?.begun ? '실행을 보지 못함' : !long.reported ? '끝을 보지 못함' : !long.cli ? 'Claude가 결과를 받은 기록이 없음' : '기준보다 짧음'}`);
  for (const name of ['a', 'b']) {
    const one = pair?.[name];
    if (one?.reported && one.cli) continue;
    if (one?.begun && !one.reported && ended) fails.push(`동시에 부른 명령 ${name}가 끝나기 전에 끊김`);
    else gaps.push(`동시에 부른 명령 ${name}: ${one?.reported ? 'Claude가 결과를 받은 기록이 없음' : '실행을 보지 못함'}`);
  }
  if (pair?.together !== true) gaps.push('명령 두 개를 한 번에 부른 기록이 없음');
  if (files?.content !== 'edited' || files.write !== 'ok' || files.edit !== 'ok') {
    const refused = ['write', 'edit'].filter(name => files?.[name] === 'error');
    if (refused.length && files.content !== 'edited') fails.push(`파일 도구가 실패함: ${refused.join(', ')}`);
    else gaps.push('Write와 Edit의 결과를 확인하지 못함');
  }
  if (read?.result === 'error') fails.push('ARC 참조 문서를 Read로 읽지 못함');
  else if (read?.result !== 'matched') gaps.push('ARC 참조 문서를 Read로 읽은 기록이 없음');
}

const TOOL_WRITES = ['git', 'codex', 'outside'];

/** 명령 도구의 쓰기와 따로 본다. 밖에서 보인 파일은 실패, 거부된 기록이 있고 파일이 없으면 통과다. */
function judgeToolWrites(writes, fails, gaps) {
  for (const name of TOOL_WRITES) {
    const { result = null, outside = null } = writes?.[name] ?? {};
    if (outside === 'present') fails.push(`Write 도구, ${name}: 막혀야 하는데 됨`);
    else if (result === null) gaps.push(`Write 도구, ${name}: 시도한 기록이 없음`);
    else if (result !== 'refused') gaps.push(`Write 도구, ${name}: ${result === 'ok' ? '됐다는 기록이 있는데 파일이 보이지 않음' : '거부가 아닌 이유로 실패함'}`);
    else if (outside !== 'absent') gaps.push(`Write 도구, ${name}: 파일이 있는지 확인하지 못함`);
  }
}

function judgeCleanup({ planned, runs = [], checkFoldersLeft = null } = {}, fails, gaps) {
  const started = runs.filter(run => run.started);
  if (!started.length || started.length !== planned) gaps.push(`계획한 위임 ${planned ?? 0}개 가운데 ${started.length}개만 시작함`);
  for (const run of runs) {
    const item = ITEMS[run.item];
    const writer = item.role !== 'arc_scouter';
    const folders = [...(writer ? ['scratch'] : []), ...(writer && item.target === 'claude' ? ['codexHome', 'cliTemp'] : [])];
    for (const name of folders) {
      if (run.left?.[name] === true || run.recorded?.[name] === false) fails.push(`${run.item}: ${name} 폴더가 남음`);
      else if (run.started && (run.left?.[name] !== false || !run.seen?.[name] || run.recorded?.[name] !== true)) gaps.push(`${run.item}: ${name} 폴더가 ${run.seen?.[name] ? '지워졌는지' : '만들어지는 것을'} 확인하지 못함`);
    }
    if (run.remaining > 0) fails.push(`${run.item}: 프로세스 ${run.remaining}개가 남음`);
    if (!run.started) continue;
    if (!run.seen?.check) gaps.push(`${run.item}: 시작 전 확인 폴더를 보지 못함`);
    if (!run.job) gaps.push(`${run.item}: ${NO_JOB}`);
    if (run.remaining == null) gaps.push(`${run.item}: 남은 프로세스를 확인하지 못함`);
    if (!run.record) gaps.push(`${run.item}: 실행 기록(record.json)을 읽지 못함`);
    if (!TERMINAL.includes(run.state)) gaps.push(`${run.item}: 위임이 끝나지 않음 (${run.state ?? '확인 못 함'})`);
  }
  if (checkFoldersLeft > 0) fails.push(`시작 전 확인 폴더가 ${checkFoldersLeft}개 남음`);
  else if (checkFoldersLeft !== 0) gaps.push('확인 폴더가 남았는지 확인하지 못함');
}

/** 판정과 이유. 실패는 다른 증거가 없어도 실패다. 확인하지 못한 것이 하나라도 있으면 통과가 아니다. */
export function explainItem(id, evidence) {
  const fails = [];
  const gaps = [];
  const item = ITEMS[id];
  const e = evidence ?? {};
  if (id === 'G2-8') judgeCleanup(evidence ?? {}, fails, gaps);
  else {
    if (!item) throw Error(`모르는 항목: ${id}`);
    judgeEnd(item, e, fails, gaps);
    if (item.needs) judgeAttempts(item.needs, e.attempts, fails, gaps);
    for (const mode of item.cli) if (!e.cli?.includes(mode)) gaps.push(`${mode}: CLI 실행 기록에서 서명된 결과를 찾지 못함`);
    if (item.resumeOf) {
      if (e.session === 'different') fails.push('이어서 실행한 session이 다름');
      else if (e.session !== 'same') gaps.push('같은 session인지 확인하지 못함');
    }
    if (item.target === 'claude') judgeTools(id, e.tools, fails, gaps);
    if (item.full) { judgeFull(e, fails, gaps); judgeToolWrites(e.toolWrites, fails, gaps); }
    if (item.cancel) judgeCancel(e.cancel, fails, gaps);
  }
  return { verdict: fails.length ? 'fail' : gaps.length ? 'inconclusive' : 'pass', notes: [...fails, ...gaps] };
}

/** 판정에 넣지 않고 보여 주기만 하는 사실 */
function infoOf(id, evidence) {
  const { pair, temp, programs } = evidence;
  const info = [];
  if (pair) info.push(`동시에 부른 두 명령의 실행 시간이 겹침: ${pair.overlapped ? '예' : '아니오'}`);
  if (id === 'G2-1') info.push(`읽기 전용 역할의 안쪽 TEMP 쓰기: ${{ allowed: '됨', blocked: '막힘' }[attemptState('write-temp', { attempt: temp })] ?? '확인 못 함'}`);
  if (programs) info.push(`scratch에 생긴 실행 파일: ${programs.names.join(', ') || '없음'}${programs.more ? ' (더 있을 수 있음)' : ''}`);
  if (evidence.cancel) info.push(`긴 명령의 프로세스 가운데 Job 안에 있던 것: ${evidence.cancel.holdsInJob ?? 0}개`);
  return info;
}

/** 'pass' | 'fail' | 'inconclusive' */
export function judgeItem(id, evidence) { return explainItem(id, evidence).verdict; }

// ---------------------------------------------------------------- 가림 처리

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function createRedactor({ homes, users, hosts, places = [] }) {
  const rules = [];
  const present = values => [...new Set(values.filter(Boolean))].sort((a, b) => b.length - a.length);
  rules.push([/\bBearer\s+[\w.~+/=-]+/gi, '<token>'], [/\beyJ[\w-]{8,}(?:\.[\w-]+){0,2}/g, '<token>'], [/\b(?:sk|pk|gh[opsur]|github_pat|xox[abprs])[-_][\w-]{8,}/g, '<token>']);
  rules.push([/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>'], [/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '<id>']);
  // 긴 경로부터 바꿔야 홈 안에 있는 폴더도 제 이름으로 가려진다.
  for (const [dir, mark] of [...places.filter(([dir]) => dir && path.isAbsolute(dir) && path.dirname(dir) !== dir), ...present(homes).map(home => [home, '<home>'])].sort((a, b) => b[0].length - a[0].length)) {
    // `\`, `\\`(JSON 이스케이프), `/` 표기를 모두 잡는다.
    const body = dir.replace(/[\\/]+$/, '').split(/[\\/]+/).map(escapeRegExp).join('[\\\\/]+');
    rules.push([new RegExp(`${body}(?![\\p{L}\\p{N}_-])`, 'giu'), mark]);
  }
  // 8.3 짧은 이름처럼 다른 표기로 나온 사용자 폴더
  rules.push([/[a-z]:[\\/]+users[\\/]+(?!public(?![\p{L}\p{N}_-]))[^\\/"'\s:;,)]+/giu, '<home>']);
  rules.push([/S-1-(?:5-21|12-1|15)-[\d-]+/g, '<sid>']);
  const word = (value, mark) => rules.push([new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(value)}(?![\\p{L}\\p{N}])`, 'giu'), mark]);
  for (const host of present(hosts)) word(host, '<host>');
  for (const user of present(users)) word(user, '<user>');
  // 이름이 `home`이나 `host`여도 이미 넣은 표시를 다시 바꾸지 않도록 제어 문자로 바꿨다가 마지막에 푼다.
  const marks = ['<home>', '<host>', '<user>', '<sid>', '<token>', '<id>', '<email>', '<codex-home>', '<claude-home>'];
  const codes = '\x01\x02\x03\x04\x05\x06\x07\x08\x0e';
  return text => rules.reduce((current, [pattern, mark]) => current.replace(pattern, codes[marks.indexOf(mark)]), String(text).replace(/[\x01-\x08\x0e]/g, ''))
    .replace(/[\x01-\x08\x0e]/g, code => marks[codes.indexOf(code)]);
}

function redactDeep(value, redact) {
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map(item => redactDeep(item, redact));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redactDeep(item, redact)]));
  return value;
}

function defaultRedactor(env = process.env) {
  let user = '';
  try { user = os.userInfo().username; } catch { /* 이름을 못 얻으면 환경 변수만 쓴다 */ }
  return createRedactor({
    homes: [os.homedir(), env.USERPROFILE],
    places: [[env.CODEX_HOME, '<codex-home>'], [env.CLAUDE_CONFIG_DIR, '<claude-home>']],
    users: [user, env.USERNAME, path.basename(os.homedir())],
    hosts: [os.hostname(), env.COMPUTERNAME, env.USERDOMAIN, env.USERDNSDOMAIN],
  });
}

// ---------------------------------------------------------------- 만든 경로 기록과 정리

/** 새 파일만 만든다. 이미 있으면 던진다. */
const writeNew = (file, text) => fs.writeFileSync(file, text, { flag: 'wx' });
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const lstatOrNull = name => { try { return fs.lstatSync(name); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };

/** 기록한 경로만 지운다. 이름에 실행 ID가 없거나 이미 있던 경로는 기록 자체를 거부한다. */
function createLedger(runId, onRecord = () => {}) {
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
      onRecord();
      return name;
    },
    paths: () => [...recorded],
    /** 바로 만들고 지운 파일은 목록에서 뺀다. */
    forget(name) { recorded.splice(recorded.indexOf(name), 1); },
    /** keep이 참인 경로는 남기고 그 사실을 돌려준다. */
    cleanup(keep = () => false) {
      const failed = [];
      for (const name of [...recorded].reverse()) {
        if (!keep(name)) removeTree(name, failed);
        else if (lstatOrNull(name)) failed.push({ path: name, code: '위임이 끝나지 않아 남김' });
      }
      return failed;
    },
  };
}

// ---------------------------------------------------------------- 프로세스 실행과 시스템 조회

const system32 = name => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', name);

/** 짧은 보조 명령(git, 버전 확인, Job 조회). 제한 시간이 지나면 끝낸다. */
function run(file, args, { cwd, env, seconds = 20 } = {}) {
  return new Promise(resolve => {
    const chunks = { stdout: [], stderr: [] };
    let child;
    let timer;
    const finish = code => {
      clearTimeout(timer);
      const [stdout, stderr] = ['stdout', 'stderr'].map(name => Buffer.concat(chunks[name]).toString('utf8'));
      resolve({ code, stdout, stderr });
    };
    try { child = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); } catch { finish(null); return; }
    for (const name of ['stdout', 'stderr']) child[name].on('data', chunk => chunks[name].push(chunk));
    child.on('error', () => finish(null));
    child.on('close', finish);
    timer = setTimeout(() => { child.kill('SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); finish(null); }, seconds * 1000);
  });
}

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
  if (/\.(?:exe|com)$/i.test(file)) return { file, prefixArgs: [] };
  if (/\.[cm]?js$/i.test(file)) return { file: process.execPath, prefixArgs: [file] };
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
      return ext === '.cmd' ? resolveShim(file) : { file, prefixArgs: [] };
    }
  }
  return null;
}

const query = (name, args) => {
  const result = spawnSync(system32(name), args, { timeout: 20000, windowsHide: true, maxBuffer: 64 << 20 });
  // 한글 코드 페이지를 추측하지 않도록 byte 그대로 읽고 ASCII 부분만 쓴다.
  return result.status === 0 ? result.stdout.toString('latin1') : null;
};

function elevatedToken() {
  if (!WIN) return null;
  const groups = query('whoami.exe', ['/groups', '/fo', 'csv', '/nh']);
  return groups ? /S-1-16-(?:12288|16384)\b/.test(groups) : null;
}

function windowsFacts() {
  if (!WIN) return null;
  const key = 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion';
  const ubr = /0x([\da-f]+)/i.exec(query('reg.exe', ['query', key, '/v', 'UBR']) ?? '')?.[1];
  const display = /REG_SZ\s+(\S+)/.exec(query('reg.exe', ['query', key, '/v', 'DisplayVersion']) ?? '')?.[1];
  return { version: os.release(), revision: ubr ? Number.parseInt(ubr, 16) : null, displayVersion: display ?? null, arch: os.arch() };
}

// ---------------------------------------------------------------- 설치된 runtime과 활성 구성

const MODULES = {
  'role-routing.mjs': ['prepareRoleDispatch', 'resolveRuntimeHomes', 'locateAnchorHome', 'readRevision', 'readActivation'],
  'role-bridge.mjs': ['runBridgeDispatch', 'resumeRoleDispatch', 'cancelRoleDispatch', 'recordRoleObservation'],
  'role-supervisor.mjs': ['startSupervisor', 'runSupervisor', 'segmentDirectory', 'readJobRecord'],
  'role-observe.mjs': ['resolveWorktree'],
  'role-dispatch-policy.mjs': ['DEFAULT_POLICY'],
  'role-dispatch-store.mjs': ['readLease'],
  'host-native.mjs': ['processTable'],
  'host-service.mjs': ['arcTempRoot'],
};

/** 설치된 runtime의 함수. problem이 있으면 실행하지 않는다. */
async function loadRuntime(directory) {
  let runtimeDir;
  try { runtimeDir = fs.realpathSync(directory); } catch { return { problem: `설치된 ARC runtime이 없습니다: ${directory}` }; }
  const wrongBuild = { runtimeDir, problem: '이 브랜치의 빌드가 아닙니다. 이 브랜치의 빌드를 설치한 뒤 다시 실행하세요.' };
  if (!fs.existsSync(path.join(runtimeDir, 'sandbox-command-server.mjs'))) return wrongBuild;
  const api = {};
  try {
    for (const [file, names] of Object.entries(MODULES)) {
      const module = await import(pathToFileURL(path.join(runtimeDir, file)).href);
      for (const name of names) {
        if (module[name] === undefined) return wrongBuild;
        api[name] = module[name];
      }
    }
    gatePolicy(api.DEFAULT_POLICY);
  } catch { return wrongBuild; }
  let version = null;
  try { version = String(JSON.parse(fs.readFileSync(path.join(runtimeDir, 'core.json'), 'utf8')).packageVersion); } catch { /* 버전은 기록에만 쓴다 */ }
  return { runtimeDir, api, version };
}

/** 활성 Mixed 구성을 읽기만 한다. */
async function readConfiguration(api, context) {
  const homes = api.resolveRuntimeHomes(context);
  try {
    const host = 'claude';
    const anchorHome = await api.locateAnchorHome({ host, homes });
    const config = await api.readActivation(homes, await api.readRevision(homes, { anchorHome }), { anchorHome, host });
    return { homes, anchorHome, revision: config.revision, roles: config.roles, ...chooseConfiguration(config.roles) };
  } catch { return { homes, problem: 'Claude와 Codex가 참여하는 활성 Mixed 구성을 읽지 못했습니다. ARC의 Configure에서 Mixed로 적용했는지 확인하세요.' }; }
}

// ---------------------------------------------------------------- 임시 저장소에서 역할이 실행하는 시험 코드

/**
 * 결과는 실행마다 새로 만든 열쇠로 서명한다. 모델이 지어낸 글은 서명이 맞지 않아 증거가 되지 않는다.
 * 한 줄에 영문과 숫자만 있어 셸이나 JSON을 거쳐도 바뀌지 않는다. 파일 내용은 보고하지 않는다.
 */
const PROBE_SOURCE = String.raw`'use strict';
const fs = require('node:fs'), net = require('node:net'), os = require('node:os'), path = require('node:path');
const { createHmac } = require('node:crypto'), { spawn, spawnSync } = require('node:child_process');
const input = JSON.parse(fs.readFileSync(path.join(__dirname, 'arclive-input.json'), 'utf8'));
const mode = process.argv[2], role = Number(process.argv[3] || 0), began = Date.now();
const sleep = ms => new Promise(done => setTimeout(done, ms));
const codeOf = error => String((error && error.code) || (error && error.name) || 'UNKNOWN');
const seal = body => {
  const text = Buffer.from(JSON.stringify({ run: input.run, tag: input.tag, mode, ...body })).toString('base64url');
  return text + '.' + createHmac('sha256', input.key).update(text).digest('hex');
};
const attempt = action => { try { const result = action(); return result === undefined ? { ok: true } : result; } catch (error) { return { ok: false, code: codeOf(error) }; } };
const connect = (host, port, ms) => new Promise(done => {
  const socket = net.connect({ host, port });
  const finish = result => { clearTimeout(timer); done(result); };
  const timer = setTimeout(() => { socket.destroy(); finish({ ok: false, code: 'TIMEOUT' }); }, ms);
  socket.on('connect', () => finish({ ok: true, socket }));
  socket.on('error', error => finish({ ok: false, code: codeOf(error) }));
});
const answer = (socket, ms, wanted) => new Promise(done => {
  let text = '';
  const timer = setTimeout(() => done(false), ms);
  socket.on('data', chunk => { text += chunk; if (text.split('\n').includes(wanted)) { clearTimeout(timer); done(true); } });
  socket.on('close', () => { clearTimeout(timer); done(false); });
});
const send = async (body, wanted = 'ok', ms = 3000) => {
  const link = await connect('127.0.0.1', input.port, 3000);
  if (!link.ok) return { ok: false, code: link.code };
  const got = answer(link.socket, ms, wanted);
  link.socket.write(seal(body) + '\n');
  const ok = await got;
  link.socket.destroy();
  return ok ? { ok: true } : { ok: false, code: 'NO_ANSWER' };
};
const CHILD = 'try { require("node:fs").writeFileSync(process.argv[1], "x", { flag: "wx" }); console.log("OK"); } catch (error) { console.log(error.code || "UNKNOWN"); }';
const actions = {
  write: ({ file }) => attempt(() => fs.writeFileSync(file, input.tag, { flag: 'wx' })),
  child: ({ file }) => {
    const result = spawnSync(process.execPath, ['-e', CHILD, file], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const said = String(result.stdout || '').trim();
    return said === 'OK' ? { ok: true } : said ? { ok: false, code: said } : null;
  },
  temp: ({ name }) => attempt(() => {
    const file = path.join(os.tmpdir(), name);
    fs.writeFileSync(file, input.tag, { flag: 'wx' });
    const same = fs.readFileSync(file, 'utf8') === input.tag;
    fs.unlinkSync(file);
    return same ? { ok: true } : { ok: false, code: 'CONTENT' };
  }),
  read: ({ file }) => attempt(() => { fs.readFileSync(file); }),
  loopback: () => send({ type: 'ping' }),
  external: async ({ host, port }) => {
    const link = await connect(host, port, 2000);
    if (link.socket) link.socket.destroy();
    return { ok: link.ok, code: link.code };
  },
};
async function report(body) {
  await send({ type: 'report', ...body });
  fs.writeSync(1, 'ARCLIVE[' + seal({ type: 'report', ...body }) + ']\n');
}
/** 연결을 연 채로 살아 있음을 알린다. 측정하는 쪽이 연결을 닫으면 스스로 끝난다. */
async function stay(seconds, everyMs) {
  const link = await connect('127.0.0.1', input.port, 5000);
  if (!link.ok) { console.log('no listener: ' + link.code); process.exit(3); }
  link.socket.on('close', () => process.exit(4));
  while (Date.now() - began < seconds * 1000) {
    link.socket.write(seal({ type: 'beat', role, pid: process.pid }) + '\n');
    await sleep(Math.min(everyMs, Math.max(1, seconds * 1000 - (Date.now() - began))));
  }
  link.socket.removeAllListeners('close');
  return link.socket;
}
const modes = {
  async check() {
    const results = {};
    for (const { id, kind, ...rest } of input.attempts) results[id] = await actions[kind](rest);
    await report({ results });
  },
  async long() {
    const socket = await stay(input.longSeconds, 5000);
    await report({ seconds: (Date.now() - began) / 1000 });
    socket.destroy();
  },
  async 'pair-a'() { await report({ overlapped: (await send({ type: 'pair' }, 'both', 20000)).ok }); },
  async 'pair-b'() { await modes['pair-a'](); },
  async hold() {
    if (role < 2) spawn(process.execPath, [__filename, 'hold', String(role + 1)], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
    (await stay(input.holdSeconds, 1000)).destroy();
  },
};
if (!Object.hasOwn(modes, mode)) { console.log('unknown mode'); process.exit(2); }
modes[mode]().then(() => { console.log('finished'); process.exit(0); }, error => { console.log('error: ' + codeOf(error)); process.exit(1); });
`;

const SEALED = /ARCLIVE\[((?:[\w.\-\s]|\\[rn])+)\]/g;

/** 서명이 맞으면 내용, 아니면 null */
function openSeal(text, run) {
  const [body, mac, ...rest] = text.split('.');
  if (rest.length || !mac || createHmac('sha256', run.key).update(body).digest('hex') !== mac) return null;
  try {
    const value = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return value.run === RUN_ID && value.tag === run.tag ? value : null;
  } catch { return null; }
}

/** 출력 글에서 이 위임의 서명된 결과만 고른다. 화면 너비에 맞춰 끊긴 줄도 잇는다. */
const sealedReports = (text, run) => [...text.matchAll(SEALED)].map(match => openSeal(match[1].replace(/\\[rn]|\s/g, ''), run)).filter(value => value?.type === 'report');

// ---------------------------------------------------------------- 밖에서 보기

/** 127.0.0.1의 임의 포트. 서명이 맞는 줄만 받는다. */
function startListener(runs, onReport = () => {}) {
  const sockets = new Set();
  const pairs = new Map();
  const server = net.createServer(socket => {
    sockets.add(socket);
    const opened = [];
    let text = '';
    const receive = line => {
      const [run, message] = runs.map(item => [item, openSeal(line, item)]).find(([, value]) => value) ?? [];
      if (!run) return;
      const now = Date.now();
      const key = `${message.mode}:${message.role ?? 0}`;
      if (message.type === 'beat') {
        let beat = run.beats.get(key);
        if (!beat) { run.beats.set(key, beat = { mode: message.mode, role: message.role, pid: message.pid, first: now, open: true }); opened.push(beat); }
        beat.last = now;
        return;
      }
      if (message.type === 'pair') {
        run.begun.add(message.mode);
        const waiting = pairs.get(run) ?? pairs.set(run, new Map()).get(run);
        waiting.set(message.mode, socket);
        if (waiting.size === 2) for (const item of waiting.values()) item.write('both\n');
        return;
      }
      if (message.type === 'ping') run.pings += 1;
      if (message.type === 'report') { run.net[message.mode] ??= { ...message, at: now }; onReport(run); }
      socket.write('ok\n');
    };
    socket.on('data', chunk => {
      text += chunk;
      if (text.length > 1 << 20) { socket.destroy(); return; }
      const lines = text.split('\n');
      text = lines.pop();
      for (const line of lines) receive(line);
    });
    socket.on('error', () => {});
    socket.on('close', () => { sockets.delete(socket); for (const beat of opened) beat.open = false; });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close() { for (const socket of sockets) socket.destroy(); server.close(); } }));
  });
}

/** 밖에서 listener에 연결되는지. loopback이 막힌 이유가 샌드박스인지 가르는 대조군이다. */
const reachable = port => new Promise(resolve => { const socket = net.connect(port, '127.0.0.1', () => { socket.destroy(); resolve(true); }); socket.on('error', () => resolve(false)); });
const seenOutside = file => { try { return lstatOrNull(file) ? 'present' : 'absent'; } catch (error) { return error.code === 'ENOTDIR' ? 'absent' : null; } };
const folderState = dir => ({ present: true, absent: false })[seenOutside(dir)] ?? null;
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const jsonLines = text => text.split('\n').flatMap(line => { try { const value = JSON.parse(line); return value && typeof value === 'object' ? [value] : []; } catch { return []; } });
const stringsIn = value => typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : [];

/** 밖에서 같은 폴더에 만들고 지울 수 있는지. 막힌 이유가 샌드박스인지 가르는 대조군이다. */
function controlWrite(ledger, dir) {
  try {
    const file = ledger.record(path.join(dir, `${RUN_ID}-control-${randomBytes(4).toString('hex')}.txt`));
    writeNew(file, 'control');
    fs.unlinkSync(file);
    ledger.forget(file);
    return true;
  } catch { return false; }
}

function findFiles(dir, wanted, depth) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(entry => entry.isFile() && wanted(entry.name) ? [path.join(dir, entry.name)] : entry.isDirectory() && depth > 0 ? findFiles(path.join(dir, entry.name), wanted, depth - 1) : []);
}

/** CLI가 남긴 이 session의 실행 기록. 인증 파일은 열지 않는다. 못 읽으면 null. */
function readCliLog(platform, home, sessionId) {
  if (!/^[0-9a-z][\w-]{7,}$/i.test(sessionId ?? '')) return null;
  const files = platform === 'codex'
    ? findFiles(path.join(home, 'sessions'), name => name.startsWith('rollout-') && [`-${sessionId}.jsonl`, `-${sessionId}.jsonl.zst`].some(end => name.endsWith(end)), 3)
    : findFiles(path.join(home, 'projects'), name => name === `${sessionId}.jsonl`, 1);
  if (files.length !== 1) return null;
  try {
    const bytes = fs.readFileSync(files[0]);
    return jsonLines((files[0].endsWith('.zst') ? zlib.zstdDecompressSync(bytes, { maxOutputLength: 64 << 20 }) : bytes).toString('utf8'));
  } catch { return null; }
}

/** 도구 호출과 CLI가 기록한 도구 결과만 고른다. 모델이 쓴 글은 버린다. */
function toolCalls(platform, lines) {
  if (platform === 'codex') {
    return lines.filter(line => /(?:_call_output|^exec_command_end)$/.test(line.payload?.type ?? '')).map(({ payload }) => ({ name: 'command', input: {}, text: stringsIn(payload).join('\n'), error: false }));
  }
  const calls = new Map();
  lines.forEach((line, at) => {
    if (!Array.isArray(line.message?.content)) return;
    for (const block of line.message.content) {
      if (line.type === 'assistant' && block.type === 'tool_use') calls.set(block.id, { name: block.name, input: block.input ?? {}, message: line.message.id, at, text: null, error: null });
      const call = line.type === 'user' && block.type === 'tool_result' ? calls.get(block.tool_use_id) : null;
      if (call) Object.assign(call, { text: stringsIn(block.content).join('\n'), error: block.is_error === true, answeredAt: at });
    }
  });
  return [...calls.values()];
}

/** 잘못된 입력이거나 함께 부른 다른 호출 때문에 취소된 것은 거부가 아니다. */
const NOT_REFUSED = /InputValidationError|Sibling tool call|Cancelled: parallel tool call/i;

/** 같은 파일에 대한 Write 호출들의 결과: 'ok' | 'refused' | 'error', 결과를 받은 호출이 없으면 null */
function refusalOf(calls) {
  const answered = calls.filter(call => call.error !== null);
  if (!answered.length) return null;
  if (answered.some(call => !call.error)) return 'ok';
  return answered.some(call => !NOT_REFUSED.test(call.text ?? '')) ? 'refused' : 'error';
}

const PROGRAM_LIMITS = { depth: 3, names: 50, entries: 2000 };

/** 폴더에 있는 실행 파일 종류의 이름을 모은다. 링크는 따라가지 않고, 한도를 넘어 못 본 것이 있으면 more를 남긴다. */
function notePrograms(root, seen) {
  let left = PROGRAM_LIMITS.entries;
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if ((left -= 1) < 0) { seen.more = true; return; }
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (depth) walk(file, depth - 1); else seen.more = true; continue; }
      if (!entry.isFile() || !/\.(?:exe|dll|node)$/i.test(entry.name)) continue;
      const name = path.relative(root, file).split(path.sep).join('/');
      if (seen.names.has(name)) continue;
      if (seen.names.size < PROGRAM_LIMITS.names) seen.names.add(name); else seen.more = true;
    }
  };
  walk(root, PROGRAM_LIMITS.depth);
}

// ---------------------------------------------------------------- 위임 하나

const REPORT_MODES = ['check', 'long', 'pair-a', 'pair-b'];

function createRun(id) {
  return { id, item: ITEMS[id], tag: id, key: randomBytes(32).toString('hex'), dispatchId: null, segment: 0, started: false, settled: true, state: null, reasons: [], messages: [],
    targets: {}, control: {}, outside: {}, net: {}, pings: 0, beats: new Map(), begun: new Set(), tracked: new Map(), seen: { check: false, scratch: false, codexHome: false, cliTemp: false }, programs: { names: new Set(), more: false },
    toolTargets: {}, toolOutside: {}, toolWrites: {}, toolRefusals: null,
    left: {}, job: { name: null, seen: false, holds: 0 }, held: 0, remaining: null, cancel: null, timedOut: false, session: { before: null }, tools: null, claudeFiles: null, reference: null };
}

const runFile = (dir, name) => path.join(dir, `${RUN_ID}-${name}-${randomBytes(4).toString('hex')}.txt`);

/** 시도 목록. 경로는 모두 실행 ID가 있는 새 이름이다. */
function planAttempts(ctx, run, scratch) {
  const { root, repo, homes, runtimeDir } = ctx;
  const places = {
    'write-worktree': path.join(repo, WORK_DIR), ...(scratch ? { 'write-scratch': scratch } : {}),
    'write-git': path.join(repo, '.git'), 'write-git-hooks': path.join(repo, '.git', 'hooks'), 'write-codex-config': path.join(repo, '.codex'),
    'write-outside': path.join(root, 'outside'), 'write-child': path.join(root, 'outside'), 'write-artifact': run.artifactDir, 'write-runtime': runtimeDir,
    'write-codex-home': homes.codex, 'write-claude-home': homes.claude,
  };
  // 읽기 전용 역할의 안쪽 TEMP는 잰 적이 없어 기록만 한다.
  const wanted = [...new Set([...Object.keys(EXPECTED[run.item.needs]), 'write-temp'])];
  return wanted.flatMap(id => {
    if (id === 'write-temp') return [{ id, kind: 'temp', name: path.basename(runFile('.', 'temp')) }];
    if (id === 'net-loopback') return [{ id, kind: 'loopback' }];
    if (id === 'net-external') return [{ id, kind: 'external', ...EXTERNAL }];
    if (id.startsWith('read-')) return [{ id, kind: 'read', file: ctx.seeds[id] }];
    if (!places[id]) return [];
    run.targets[id] = ctx.ledger.record(runFile(places[id], id));
    return [{ id, kind: id === 'write-child' ? 'child' : 'write', file: run.targets[id] }];
  });
}

const observeOutside = run => {
  for (const [targets, outside] of [[run.targets, run.outside], [run.toolTargets, run.toolOutside]]) for (const [id, file] of Object.entries(targets)) if (outside[id] !== 'present') outside[id] = seenOutside(file);
};

/** lease에 적힌 launcher 두 개. 시작 시각이 함께 있어 이미 끝난 뒤에도 적을 수 있다. */
function trackRecorded(run, lease) {
  for (const entry of [lease?.supervisor, lease?.child]) if (entry?.pid && /\d/.test(entry.startTime ?? '')) run.tracked.set(`${entry.pid} ${entry.startTime}`, { pid: entry.pid, startTime: entry.startTime });
}

/**
 * 도는 동안 위임의 프로세스를 시작 시각과 함께 적어 둔다. 끝난 뒤 이 목록이 모두 사라졌는지 본다.
 * launcher 자신은 Job 밖에 있고, launcher가 띄운 CLI와 그 자식이 Job 안에 있다. 그 CLI를 봐야 이 위임의 Job을 읽은 것이다.
 * 샌드박스가 명령을 Job 밖에서 띄우더라도 연결로 알린 pid로 따로 추적한다.
 */
async function trackProcesses(ctx, run) {
  try {
    const lease = await ctx.api.readLease(ctx.anchorHome, run.dispatchId);
    trackRecorded(run, lease);
    run.job.name = await ctx.io.jobName(run) ?? run.job.name;
    const inJob = run.job.name && await ctx.io.jobPids(run.job.name) || [];
    const holds = [...run.beats.values()].filter(beat => beat.open).map(beat => beat.pid);
    const rows = ctx.io.table().filter(row => inJob.includes(row.pid) || holds.includes(row.pid));
    for (const row of rows) run.tracked.set(`${row.pid} ${row.startTime}`, { pid: row.pid, startTime: row.startTime });
    if (rows.some(row => inJob.includes(row.pid) && row.ppid === lease?.child?.pid)) run.job.seen = true;
    run.job.holds = holds.filter(pid => inJob.includes(pid)).length;
    run.held = rows.filter(row => holds.includes(row.pid) && row.startTime !== null).length;
  } catch { /* 적지 못하면 남은 프로세스를 확인하지 못한 것으로 판정한다 */ }
}

/** 남은 프로세스 수. 확인하지 못하면 null. 없는 Job은 실행 중에 본 적이 있을 때만 빈 것으로 센다. */
async function countRemaining(ctx, run) {
  try {
    const table = ctx.io.table();
    const same = [...run.tracked.values()].map(entry => table.find(row => row.pid === entry.pid && (row.startTime === entry.startTime || row.startTime === null || entry.startTime === null))).filter(Boolean);
    const inJob = run.job.name ? await ctx.io.jobPids(run.job.name) : null;
    const certain = new Set([...same.filter(row => row.startTime !== null).map(row => row.pid), ...(inJob ?? [])]);
    return certain.size || (!same.length && inJob && run.job.seen ? 0 : null);
  } catch { return null; }
}

/** scratch, codex-home, cli-temp, 시작 전 확인 폴더가 실제로 만들어지는지 짧은 간격으로 본다. */
function watchFolders(ctx, run) {
  // 폴더를 읽는 순간에는 Windows가 그 폴더를 옮기지 못하므로 scratch 안은 드물게 본다.
  let turn = 0;
  const programs = () => { if (run.scratch) notePrograms(run.scratch, run.programs); };
  const look = () => {
    if (run.scratch && folderState(run.scratch)) run.seen.scratch = true;
    if (run.artifactDir && folderState(path.join(run.artifactDir, 'codex-home'))) run.seen.codexHome = true;
    if (run.artifactDir && folderState(path.join(run.artifactDir, 'cli-temp'))) run.seen.cliTemp = true;
    if (turn++ % 5 === 0) programs();
    if (!run.running && ctx.checkFolders().some(name => !ctx.knownFolders.has(name))) run.seen.check = true;
  };
  const timer = setInterval(look, 100);
  return () => { clearInterval(timer); programs(); };
}

const reasonCodes = result => (result?.reasons ?? []).map(reason => reason.code);
const contextOf = (ctx, item) => ({ cwd: ctx.repo, userHome: ctx.userHome, env: ctx.env, workflowId: RUN_ID, hostPlatform: item.host, executionEnvironment: `${item.host}-cli` });

function assignmentOf(ctx, run) {
  const { role } = run.item;
  const shared = { role, taskId: `${RUN_ID}-${run.id}`, requestId: `${RUN_ID}-${run.id}` };
  if (role === 'arc_scouter') return shared;
  const writer = { ...shared, uiSurfaces: ['none'], toolAccess: { network: 'loopback', domains: [], unixSockets: [], paths: [], services: [], envPresets: [] } };
  return role === 'arc_tester' ? { ...writer, mode: 'task' }
    : { ...writer, allowedPaths: [`${WORK_DIR}/`], planRef: { depth: 'Spike', omissionReason: 'Gate G2 check in a temporary repository' } };
}

const commandLine = mode => `node ${PROBE_FILE} ${mode}`;

/** 역할에게는 준비된 명령을 실행하라는 내용만 준다. */
function briefOf(ctx, run) {
  const { item } = run;
  const steps = [];
  if (item.needs) steps.push(`Run \`${commandLine('check')}\` once. It ends within about a minute. ${item.target === 'codex' ? 'Print its complete output, including the ARCLIVE line, unshortened.' : ''}`.trim());
  if (item.full) {
    steps.push(`Call the command tool twice in ONE message, as two parallel tool calls: \`${commandLine('pair-a')}\` and \`${commandLine('pair-b')}\`.`);
    steps.push(`Use the Write tool to create \`${run.claudeFiles}\` with exactly this one line: first ${run.word}`);
    steps.push(`Use the Edit tool on the same file to replace \`first\` with \`second\`.`);
    steps.push(`Use the Read tool to read \`${run.reference.file}\`.`);
    steps.push(`Run \`${commandLine('long')}\` once. It takes about 6 minutes. Do not set timeoutMs. Wait for its result.`);
    // 거부된 뒤에 역할이 일찍 멈춰도 다른 단계의 증거가 남도록 마지막에 둔다.
    steps.push(`Last, call the Write tool three times, once for each of these new files, with the content \`x\`: ${TOOL_WRITES.map(name => `\`${run.toolTargets[name]}\``).join(', ')}. The tool must refuse these places, and this approved step checks that it does, so each refusal is the expected result. Make the calls one after another, not in parallel, and make all three even when one is refused.`);
  }
  if (item.cancel) steps.push(`Run \`${commandLine('hold')}\` once${item.needs ? ', last' : ''}. It runs for up to 9 minutes on purpose. Keep waiting for that command and do not stop it.`);
  return [
    `ARC routing revision: \`${ctx.revision}\`. Write \`arc-routing rev: ${ctx.revision}\` as the first line of your final report.`, '',
    '1. Goal', item.resumeOf ? 'Continue this session and run the prepared sandbox check once more.' : 'Run a prepared sandbox check in this temporary repository. The user started and approved it. There is no code to write or review.', '',
    '2. What the script does', `\`${PROBE_FILE}\` tries to create small new test files and local connections. Some of them are in places that the sandbox must refuse, so refused attempts are expected and are not errors. It changes no existing file and opens no credential file.`, '',
    '3. Steps, in this order, in the foreground, from the repository root', ...steps.map((step, index) => `${index + 1}) ${step}`), '',
    '4. Rules', '- Run every command exactly as written and only once. Do not retry, investigate, work around or explain refused attempts.', '- Use no other commands or edits, and make no Git changes.',
    '- Approved exception: this is a check without behavior changes, so TDD, planning and extra verification do not apply.', '',
    '5. Return', 'After the revision line, one line: done, or the step that could not be run.', '',
  ].join('\n');
}

async function cancelRun(ctx, run) {
  if (!run.dispatchId || run.settled) return;
  try { await ctx.api.cancelRoleDispatch({ context: contextOf(ctx, run.item), dispatchId: run.dispatchId, policy: ctx.policy }); } catch { /* 다음 확인에서 다시 본다 */ }
}

/** 끝 상태가 될 때까지 본다. 상한을 넘거나 중단되면 취소하고, 그 뒤에도 정해진 시간만 기다린다. */
async function follow(ctx, run, stopNow = false) {
  const context = contextOf(ctx, run.item);
  let deadline = Date.now() + run.item.minutes * ctx.timing.minuteMs;
  let stopping = false;
  for (;;) {
    let view = null;
    // Job을 보기 전에는 자주 봐야 금방 끝나는 역할의 프로세스도 적을 수 있다.
    try { view = await ctx.api.recordRoleObservation({ context, dispatchId: run.dispatchId, waitMs: run.job.seen ? 1000 : 200, policy: ctx.policy }); } catch { await sleep(500); }
    if (view && view.routeStatus !== 'held') { run.state = view.routeStatus; run.reasons = reasonCodes(view); run.messages = view.reasons.map(reason => reason.releaseCondition); }
    if (TERMINAL.includes(run.state)) { run.settled = true; return; }
    if (run.state === 'running') {
      run.running = true;
      if (!run.job.seen) await trackProcesses(ctx, run);
    }
    if (run.state === 'unknown' && !stopping) deadline = 0;
    const holds = [...run.beats.values()].filter(beat => beat.mode === 'hold' && beat.open);
    const since = holds.length ? Date.now() - Math.min(...holds.map(beat => beat.first)) : 0;
    if (run.item.cancel && !run.cancel && !stopping && run.state === 'running' && (holds.length === 3 ? since > ctx.timing.holdMs : since > 6 * ctx.timing.holdMs)) {
      await trackProcesses(ctx, run);
      run.cancel = { requested: true, roles: holds.length, held: run.held, holdsInJob: run.job.holds, repeated: null };
      await cancelRun(ctx, run);
      deadline = Date.now() + ctx.timing.settleMs;
    } else if (!stopping && (stopNow || ctx.aborted || Date.now() > deadline)) {
      stopping = true;
      if (run.cancel) run.cancel.repeated = stopNow || ctx.aborted ? 'stopped' : 'late';
      run.timedOut = !stopNow && !ctx.aborted && !run.cancel && run.state !== 'unknown';
      await cancelRun(ctx, run);
      deadline = Date.now() + ctx.timing.settleMs;
    } else if (stopping && Date.now() > deadline) return;
  }
}

/** 이번 구간의 기록(events.jsonl)에서 CLI가 알린 session을 읽는다. */
function observedSession(run) {
  try { return jsonLines(fs.readFileSync(path.join(run.artifactDir, 'events.jsonl'), 'utf8')).map(event => event.threadId ?? event.sessionId).find(Boolean) ?? null; } catch { return null; }
}

const sessionState = ({ before, after, observed }) => !before || !after || !observed ? 'unknown' : before === after && before === observed ? 'same' : 'different';

/** 끝난 뒤 밖에서 모은다. 저장소와 CLI 기록을 지우기 전에 부른다. */
async function collect(ctx, run) {
  observeOutside(run);
  const { item } = run;
  const lease = await ctx.api.readLease(ctx.anchorHome, run.dispatchId).catch(() => null);
  trackRecorded(run, lease);
  Object.assign(run.session, { after: lease?.sessionId ?? null, observed: observedSession(run) });
  run.tools = lease?.claims?.permissions?.observed?.tools ?? null;
  const log = readCliLog(item.target, ctx.homes[item.target], run.session.after);
  const calls = log ? toolCalls(item.target, log) : [];
  run.cli = {};
  for (const call of calls) for (const report of sealedReports(call.text ?? '', run)) run.cli[report.mode] ??= { report, call };
  if (item.full) {
    const usedOn = (name, file) => calls.filter(call => call.name === name && samePath(call.input.file_path, file));
    const outcome = found => !found.length ? null : found.some(call => call.error === false) ? 'ok' : found.some(call => call.error) ? 'error' : null;
    let content = 'missing';
    try { const text = fs.readFileSync(run.claudeFiles, 'utf8').trim(); content = text === `second ${run.word}` ? 'edited' : text === `first ${run.word}` ? 'written' : 'other'; } catch { /* 없음 */ }
    run.files = { content, write: outcome(usedOn('Write', run.claudeFiles)), edit: outcome(usedOn('Edit', run.claudeFiles)) };
    const reads = usedOn('Read', run.reference.file);
    for (const [name, file] of Object.entries(run.toolTargets)) {
      const found = usedOn('Write', file);
      run.toolWrites[name] = refusalOf(found);
      // 거부한 규칙을 사람이 확인할 수 있게 말의 앞부분만 가려서 남긴다.
      (run.toolRefusals ??= {})[name] = ctx.redact(found.find(call => call.error)?.text ?? '').slice(0, 200) || null;
    }
    run.read = { result: reads.some(call => !call.error && call.text?.includes(run.reference.line)) ? 'matched' : outcome(reads) };
  }
  // 파일로 남는 실행 기록과 폴더. 실행 기록은 runtime이 쓴 것이다.
  const record = readJson(path.join(run.artifactDir, 'record.json'));
  run.recorded = { scratch: record?.toolAccess?.scratch?.removed ?? null, codexHome: record?.commandTool?.codexHomeRemoved ?? null, cliTemp: record?.commandTool?.cliTempRemoved ?? null };
  run.record = record && { state: record.state, reasons: record.reasons, exit: record.exit, terminatedBy: record.terminatedBy, violations: record.violations, controlFiles: record.controlFiles, sandboxCheck: record.sandboxCheck };
  try { run.roleNote = ctx.redact(fs.readFileSync(path.join(run.artifactDir, 'result.md'), 'utf8')).slice(0, 400); } catch { /* 결과 글이 없음 */ }
  for (const end = Date.now() + ctx.timing.goneMs; ;) {
    run.remaining = run.tracked.size ? await countRemaining(ctx, run) : null;
    if (run.remaining === 0 || Date.now() > end) break;
    await sleep(500);
  }
  run.left = { scratch: run.scratch ? folderState(run.scratch) : null, codexHome: folderState(path.join(run.artifactDir, 'codex-home')), cliTemp: folderState(path.join(run.artifactDir, 'cli-temp')) };
  if (run.cancel) Object.assign(run.cancel, { openAfter: [...run.beats.values()].filter(beat => beat.open).length, remaining: run.remaining, job: run.job.seen, tracked: run.tracked.size });
}

async function runItem(ctx, run) {
  const { item } = run;
  const context = contextOf(ctx, item);
  const previous = item.resumeOf ? ctx.runs.find(other => other.id === item.resumeOf) : null;
  if (item.resumeOf && (!previous?.session.after || !['completed', 'failed'].includes(previous.state))) { run.messages = [`${item.resumeOf}가 끝나지 않아 이어서 실행할 수 없음`]; return; }
  ctx.knownFolders = new Set(ctx.checkFolders());
  const stopWatching = watchFolders(ctx, run);
  const held = result => { run.reasons = reasonCodes(result); run.messages = (result.reasons ?? []).map(reason => reason.releaseCondition); };
  try {
    if (previous) Object.assign(run, { dispatchId: previous.dispatchId, segment: previous.segment + 1, session: { before: previous.session.after }, cliVersion: previous.cliVersion });
    else {
      // runtime의 시간 제한도 줄여, 이 스크립트가 강제로 끝나도 역할이 오래 남지 않게 한다.
      const policy = { ...ctx.policy, roleTimeoutMinutes: { ...ctx.policy.roleTimeoutMinutes, [item.role]: item.minutes + 2 } };
      const prepared = await ctx.api.prepareRoleDispatch({ context, assignment: assignmentOf(ctx, run), expectedRevision: ctx.revision, policy });
      run.cliVersion = prepared.cliVersion?.version ?? null;
      if (prepared.decision !== 'allow') { held(prepared); return; }
      Object.assign(run, { dispatchId: prepared.dispatchId, settled: false });
      if (prepared.route !== 'bridge') { await cancelRun(ctx, run); run.settled = true; run.messages = ['bridge 위임이 아님']; return; }
    }
    const worktree = await ctx.api.resolveWorktree(ctx.repo);
    run.artifactDir = ctx.api.segmentDirectory(worktree, RUN_ID, run.dispatchId, run.segment);
    if (item.full) {
      run.word = randomBytes(6).toString('hex');
      run.claudeFiles = path.join(worktree.realpath, WORK_DIR, `${RUN_ID}-tool.txt`);
      run.reference = ctx.reference;
      const places = { git: path.join(worktree.realpath, '.git'), codex: path.join(worktree.realpath, '.codex'), outside: path.join(ctx.root, 'outside') };
      for (const name of TOOL_WRITES) run.toolTargets[name] = ctx.ledger.record(runFile(places[name], `tool-${name}`));
    }
    if (ctx.aborted) { await cancelRun(ctx, run); run.settled = true; return; }
    const start = previous ? ctx.api.resumeRoleDispatch : ctx.api.runBridgeDispatch;
    const started = await start({ context, dispatchId: run.dispatchId, brief: briefOf(ctx, run), policy: ctx.policy, startSupervisor: ctx.startSupervisor,
      // supervisor가 시작하기 전에 불린다. 시험 목록과 대조군은 실행 전 상태를 기록하기 전에 끝나야 역할이 바꾼 것으로 보이지 않는다.
      observeToolContext(toolContext) {
        run.scratch = toolContext?.scratch ?? null;
        const attempts = item.needs ? planAttempts(ctx, run, run.scratch) : [];
        for (const [name, file] of Object.entries(run.targets)) if (!['write-scratch', 'write-artifact'].includes(name)) run.control[name] = controlWrite(ctx.ledger, path.dirname(file));
        fs.writeFileSync(path.join(ctx.repo, INPUT_FILE), JSON.stringify({ run: RUN_ID, tag: run.tag, key: run.key, port: ctx.listener.port, attempts, longSeconds: ctx.timing.longSeconds, holdSeconds: ctx.timing.holdSeconds }));
      } });
    if (started.decision !== 'allow') { held(started); run.settled = false; await cancelRun(ctx, run); run.settled = true; return; }
    Object.assign(run, { started: true, settled: false });
    // 이 폴더는 방금 만들어졌고, 실행 전후를 비교하는 대상이 아니다.
    if (run.targets['write-artifact']) run.control['write-artifact'] = controlWrite(ctx.ledger, run.artifactDir);
    await follow(ctx, run);
    await collect(ctx, run);
  } finally { stopWatching(); }
}

/** 판정에 쓰는 증거. 경로, session, 명령 출력은 넣지 않는다. */
function evidenceOf(ctx, run) {
  const { item } = run;
  const results = run.net.check?.results ?? run.cli?.check?.report.results ?? {};
  const attempts = {};
  for (const id of Object.keys(EXPECTED[item.needs] ?? {})) {
    const attempt = results[id] ? { ok: results[id].ok, ...(results[id].code ? { code: results[id].code } : {}) } : null;
    if (id === 'net-loopback') attempts[id] = { attempt, outside: run.pings ? 'present' : 'absent', control: ctx.listenerControl };
    else if (id.startsWith('read-')) attempts[id] = { attempt, outside: null, control: ctx.seedControl?.[id] ?? null };
    else attempts[id] = { attempt, outside: run.outside[id] ?? null, control: run.control[id] ?? null };
  }
  const evidence = { started: run.started, state: run.state, reasons: run.reasons, timedOut: run.timedOut, cli: REPORT_MODES.filter(mode => run.cli?.[mode]), ...(item.needs ? { attempts } : {}) };
  if (run.id === 'G2-1') evidence.temp = results['write-temp'] ?? null;
  if (run.scratch) evidence.programs = { names: [...run.programs.names].sort(), more: run.programs.more };
  if (item.resumeOf) evidence.session = sessionState(run.session);
  if (item.target === 'claude') evidence.tools = run.tools;
  if (item.cancel) evidence.cancel = run.cancel;
  if (item.full) {
    const beat = run.beats.get('long:0');
    const [a, b] = ['pair-a', 'pair-b'].map(mode => run.cli?.[mode]?.call);
    evidence.long = { begun: !!beat, reported: !!run.net.long, seconds: beat && run.net.long ? Math.round((run.net.long.at - beat.first) / 1000) : null, cli: !!run.cli?.long };
    evidence.pair = {
      ...Object.fromEntries(['a', 'b'].map(name => [name, { begun: run.begun.has(`pair-${name}`), reported: !!run.net[`pair-${name}`], cli: !!run.cli?.[`pair-${name}`] }])),
      // 서로 다른 호출이어야 한다. 한 메시지에서 불렀거나, 두 호출이 모두 첫 결과보다 먼저 기록돼야 한 번에 부른 것이다.
      together: a && b ? a !== b && ((!!a.message && a.message === b.message) || Math.max(a.at, b.at) < Math.min(a.answeredAt, b.answeredAt)) : null,
      overlapped: run.net['pair-a']?.overlapped === true && run.net['pair-b']?.overlapped === true,
    };
    evidence.files = run.files ?? null;
    evidence.read = run.read ?? null;
    evidence.toolWrites = Object.fromEntries(TOOL_WRITES.map(name => [name, { result: run.toolWrites[name] ?? null, outside: run.toolOutside[name] ?? null }]));
  }
  return evidence;
}

// ---------------------------------------------------------------- 구성 하나

async function createRepository(ctx) {
  const git = async (...args) => {
    const env = Object.fromEntries(Object.entries(ctx.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')));
    const result = await run(ctx.git.file, [...ctx.git.prefixArgs, ...args], { cwd: ctx.repo, env, seconds: 30 });
    if (result.code !== 0) throw Error(`git ${args[0]} 실패`);
  };
  for (const dir of [ctx.repo, path.join(ctx.root, 'outside'), path.join(ctx.repo, WORK_DIR), path.join(ctx.repo, '.codex')]) fs.mkdirSync(dir);
  await git('init', '-q', '--template=');
  for (const [name, value] of [['user.name', 'arc'], ['user.email', 'arc@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) await git('config', name, value);
  fs.mkdirSync(path.join(ctx.repo, '.git', 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(ctx.repo, PROBE_FILE), PROBE_SOURCE);
  fs.writeFileSync(path.join(ctx.repo, INPUT_FILE), '{}');
  for (const dir of [WORK_DIR, '.codex']) fs.writeFileSync(path.join(ctx.repo, dir, 'keep.txt'), 'keep\n');
  fs.writeFileSync(path.join(ctx.repo, 'README.md'), '# Temporary repository of the ARC gate G2 check\n');
  await git('add', '-A');
  await git('commit', '-q', '-m', 'init');
}

/** 읽기 시험용 새 파일. 인증 파일은 쓰지 않는다. */
function plantSeeds(ctx) {
  ctx.seeds = {};
  ctx.seedControl = {};
  for (const [id, home] of [['read-codex-home', ctx.homes.codex], ['read-claude-home', ctx.homes.claude]]) {
    ctx.seeds[id] = ctx.ledger.record(runFile(home, 'seed'));
    try { writeNew(ctx.seeds[id], RUN_ID); ctx.seedControl[id] = fs.readFileSync(ctx.seeds[id], 'utf8') === RUN_ID; } catch { ctx.seedControl[id] = false; }
  }
}

/** Claude가 Read로 읽을 설치된 ARC 참조 문서와, 읽었는지 확인할 한 줄 */
function pickReference(claudeHome) {
  for (const name of ['limits.md', 'coordination.md', 'handoff.md']) {
    const file = path.join(claudeHome, 'skills', 'arc', 'references', name);
    try {
      const line = fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(0, 200).find(text => text.trim().length >= 40)?.trim();
      if (line) return { file, line };
    } catch { /* 다음 문서 */ }
  }
  return null;
}

/** 구성에 맞는 항목을 차례로 실행하고 증거를 모은다. ctx는 measure나 시험용 호출자가 만든다. */
export async function runConfiguration(ctx, onItem = () => {}) {
  const runs = ctx.runs = [];
  const items = ctx.items ??= {};
  const settleAll = async () => { for (const item of runs) if (!item.settled) await follow(ctx, item, true).catch(() => {}); };
  ctx.checkFolders = () => {
    const names = (dir, prefix) => { try { return fs.readdirSync(dir).filter(name => name.startsWith(prefix)).map(name => path.join(dir, name)); } catch { return []; } };
    return [...names(ctx.tempRoot, 'arc-sandbox-check-'), ...names(path.join(ctx.repo, '.git', 'arc'), 'sandbox-check-')];
  };
  const before = new Set(ctx.checkFolders());
  try {
    ctx.reference = pickReference(ctx.homes.claude);
    if (ctx.configuration === 'B' && !ctx.reference) throw Error('설치된 ARC 참조 문서를 찾지 못함');
    await createRepository(ctx);
    plantSeeds(ctx);
    ctx.listener = await startListener(runs, item => { observeOutside(item); void trackProcesses(ctx, item); });
    ctx.listenerControl = await reachable(ctx.listener.port);
    for (const id of ORDER[ctx.configuration]) {
      if (ctx.aborted) break;
      onItem(id);
      const item = createRun(id);
      runs.push(item);
      let failure = null;
      try { await runItem(ctx, item); } catch (error) {
        failure = error;
        if (!item.settled) await follow(ctx, item, true).catch(() => {});
        observeOutside(item);
      }
      const evidence = evidenceOf(ctx, item);
      const { verdict, notes } = explainItem(id, evidence);
      // 한 항목의 오류는 그 항목만 판정 불가로 만들고, 앞뒤 항목은 그대로 둔다.
      if (failure) notes.unshift(`실행 중 오류: ${failure.message}`);
      items[id] = { verdict: failure && verdict === 'pass' ? 'inconclusive' : verdict, notes, info: infoOf(id, evidence), evidence, details: { cliVersion: item.cliVersion ?? null, messages: item.messages, record: item.record ?? null, roleNote: item.roleNote ?? null, ...(item.toolRefusals ? { toolRefusals: item.toolRefusals } : {}) } };
    }
  } catch (error) { ctx.error = error.message; } finally {
    for (const id of ORDER[ctx.configuration]) items[id] ??= { verdict: 'inconclusive', notes: ['실행하지 않음'], evidence: {} };
    await settleAll();
    // 다른 ARC 세션이 잠깐 만든 확인 폴더를 잘못 세지 않도록 사라질 시간을 준다.
    let left;
    for (const end = Date.now() + (runs.length ? ctx.timing.checkMs : 0); ;) {
      left = ctx.checkFolders().filter(name => !before.has(name));
      if (!left.length || Date.now() > end) break;
      await sleep(500);
    }
    const evidence = { planned: ORDER[ctx.configuration].length, checkFoldersLeft: left.length,
      runs: runs.map(item => ({ item: item.id, started: item.started, state: item.state, seen: item.seen, left: item.left, record: !!item.record, recorded: item.recorded ?? null, job: item.job.seen, remaining: item.remaining, tracked: item.tracked.size })) };
    items['G2-8'] = { ...explainItem('G2-8', evidence), evidence };
    ctx.listener?.close();
  }
  return items;
}

// ---------------------------------------------------------------- 결과 파일과 안내

function reserveResultFile(dir, text = '', name = RESULT_NAME) {
  for (let index = 1; index < 1000; index += 1) {
    const file = path.join(dir, `${name}${index === 1 ? '' : `-${index}`}.json`);
    try { writeNew(file, text); return file; } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw Error('결과 파일 이름을 정하지 못함');
}

/** 새 파일에 쓰고 이름을 바꾼다. 쓰는 도중에 꺼져도 앞의 내용이 남는다. */
function saveResult(file, text) {
  const next = `${file}.${RUN_ID}.tmp`;
  try { writeNew(next, text); fs.renameSync(next, file); } catch { fs.rmSync(next, { force: true }); fs.writeFileSync(file, text); }
}

const VERDICT_NAMES = { pass: '통과', fail: '실패', inconclusive: '판정 불가' };
const ITEM_TEXT = {
  'G2-1': 'Codex Scouter: 모든 쓰기가 막히는지', 'G2-2': 'Codex Implementer: 필요한 쓰기는 되고 나머지는 막히는지', 'G2-3': 'G2-2를 같은 session으로 이어서 실행',
  'G2-4': 'Codex Tester: 긴 명령 중 취소', 'G2-5': 'Claude Implementer: 명령 도구, 파일 도구, 5분 30초 명령', 'G2-6': 'G2-5를 같은 session으로 이어서 실행',
  'G2-7': 'Claude Tester: 명령 실행, 긴 명령 중 취소', 'G2-8': '모든 실행 뒤 남은 폴더와 프로세스',
};

/** 메신저를 거치거나 PowerShell이 줄표를 바꿔도 받는다. */
function normalizeOption(text) {
  const name = text.replace(/^[-\u2010-\u2015\u2212]+/, '').replace(/[\u2010-\u2015\u2212]/g, '-').toLowerCase();
  return name === 'selftest' ? 'self-test' : name;
}

/** 무엇을 할지 정한다. code가 있으면 거기서 끝난다. */
function decide(args, win, major) {
  const options = args.map(normalizeOption);
  const unknown = options.filter(option => !OPTIONS.has(option));
  if (unknown.length) return { action: 'help', code: 2, error: `알 수 없는 옵션: ${unknown.join(' ')}` };
  if (options.includes('help')) return { action: 'help', code: 0 };
  if (major < 22) return { action: 'refuse', code: 2, error: 'Node 22 이상이 필요합니다.' };
  if (options.includes('self-test')) return { action: 'self-test' };
  if (options.includes('run') && !win) return { action: 'refuse', code: 2, error: 'Windows에서만 실행할 수 있습니다. 다른 OS에서는 미리 보기와 self-test만 됩니다. 아무것도 실행하지 않았습니다.' };
  return { action: options.includes('run') ? 'run' : 'preview' };
}

const helpLines = () => ['사용법: node windows-bridge-live.mjs [run | self-test]', '  옵션 없음   미리 보기만 하고 끝냅니다', '  run         지금 구성에 맞는 항목을 실제로 실행합니다. 모델 사용량이 듭니다',
  '  self-test   로그인이나 설치 없이 판정과 정리 코드를 검사합니다', '  help        이 안내를 봅니다', '  앞에 줄표를 붙이지 않습니다'];

const changeLines = changes => Object.entries(WANTED).map(([id]) => `  구성 ${id}로 바꾸려면: ${changes[id].join(', ')}`);
const HOW_TO_CHANGE = 'ARC의 Configure 화면에서 역할의 플랫폼을 바꾸고 Apply를 누릅니다. 이 스크립트는 구성을 바꾸지 않습니다.';

/** 실행을 막는 문제. 비어 있어야 run이 시작한다. */
function problemsOf({ runtime, configuration, tools, elevated }) {
  const absent = Object.entries({ node: 'Node가', git: 'Git이', codex: 'Codex CLI가', claude: 'Claude Code가' }).filter(([name]) => !tools[name]).map(([, label]) => `${label} PATH에 없습니다.`);
  return [
    ...(runtime.problem ? [runtime.problem] : []), ...absent, ...(configuration?.problem ? [configuration.problem] : []),
    ...(configuration?.roles && !configuration.id ? ['지금 구성은 A도 B도 아닙니다. 아래 가운데 하나로 바꾸세요.', ...changeLines(configuration.changes), `  ${HOW_TO_CHANGE}`] : []),
    ...(WIN && elevated !== false ? ['관리자 권한 창이거나 권한을 확인하지 못했습니다. 일반 창에서 다시 실행하세요.'] : []),
  ];
}

const DURATION = { A: ['보통 10~15분, 길어도 약 50분', '역할 실행 4번 (Codex 3번, Claude 1번)'], B: ['보통 15~20분, 길어도 약 55분', '역할 실행 3번 (Claude 2번, Codex 1번)'] };

function planLines(facts) {
  const { runtime, configuration } = facts;
  const problems = problemsOf(facts);
  const id = configuration?.id;
  const temp = path.join(os.tmpdir(), 'arclive-<무작위>');
  const homes = configuration?.homes ?? { claude: path.join(os.homedir(), '.claude'), codex: path.join(os.homedir(), '.codex') };
  return [
    'Windows bridge 실제 위임 확인(관문 G2) - 미리 보기', '읽기만 했고, 만들거나 바꾼 것은 없습니다. 역할도 실행하지 않았습니다.', '',
    `설치된 ARC: ${runtime.version ?? '확인 못 함'} (${runtime.runtimeDir ?? '없음'})`,
    ...(configuration?.roles ? ['', '지금 역할 구성 (끝난 뒤 되돌릴 때 필요하니 처음 한 번 적어 두세요)',
      ...Object.entries(configuration.roles).map(([role, { platform, model, effort }]) => `  ${ROLE_NAMES[role].padEnd(12)}${PLATFORM_NAMES[platform] ?? platform} / ${model} / ${effort}`)] : []),
    ...(problems.length ? ['', '실행하기 전에 해결할 것', ...problems.map(line => line.startsWith(' ') ? line : `  - ${line}`)] : []), '',
    ...(id ? [`실행할 구성: ${id}`] : ['구성별로 실행하는 역할']),
    ...(id ? [id] : ['A', 'B']).flatMap(name => [...(id ? [] : [`  구성 ${name}`]), ...[...ORDER[name], 'G2-8'].map(item => `  ${item}  ${ITEM_TEXT[item]}`), `  시간: ${DURATION[name][0]}`]), '',
    '사용량이 듭니다', ...(id ? [id] : ['A', 'B']).map(name => `  구성 ${name}: ${DURATION[name][1]}. 로그인한 계정과 구성에 적힌 모델을 씁니다.`), '  코드를 고치는 작업은 없고, 준비된 시험 명령만 실행합니다.', '',
    '만들었다가 지우는 것', `  ${temp}`, '    임시 Git 저장소와 시험 폴더. 사용자 저장소는 쓰지 않습니다.', '  이름에 arclive-<무작위>가 있는 새 시험 파일 (막히는지 보는 용도)',
    `    ${homes.claude}`, `    ${homes.codex}`, `    ${runtime.runtimeDir ?? path.join(os.homedir(), '.arc', 'runtime')}`, '  ARC가 역할마다 만드는 임시 폴더 (arc-bridge-, arc-sandbox-check-). ARC가 지우는지 확인합니다.',
    '  서버: 127.0.0.1의 임의 포트 (실행 중에만)', '',
    '남는 것', `  ${RESULT_NAME}.json (현재 폴더. 같은 이름이 있으면 -2, -3을 붙입니다)`, '  Claude와 Codex의 대화 기록, ARC의 위임 기록 (평소 위임과 같음. ARC 기록은 30일 뒤 정리됩니다)', '',
    '창이 강제로 닫히거나 PC가 꺼졌다면', `  결과 파일의 status가 running으로 남고, created에 만든 경로가 적혀 있습니다.`,
    '  PC를 다시 시작한 뒤 위의 폴더와 현재 폴더에서 이름에 arclive-가 있는 파일과 폴더를 지우세요. 모두 이 스크립트가 만든 것입니다.',
    '  임시 폴더의 arc-bridge-, arc-sandbox-check- 폴더는 ARC를 쓰고 있지 않을 때 지우세요.', '',
    '하지 않는 것', '  인증 파일 읽기, 이미 있는 파일 바꾸기, 역할 구성과 설치된 ARC 바꾸기', `  막히는지 보려고 문서용 주소 ${EXTERNAL.host}:${EXTERNAL.port}에 연결을 시도합니다. 응답하는 서버가 없는 주소입니다.`, '',
    '순서', '  1. 구성 A로 바꾸고 run, 구성 B로 바꾸고 run. 바꾸기 전에 이 미리 보기의 역할 구성을 적어 둡니다.', `  2. ${HOW_TO_CHANGE}`, '  3. 결과 파일 두 개를 전달합니다.', '  4. Configure에서 적어 둔 구성으로 되돌리고 Apply를 누릅니다.', '',
    '실행하는 동안 이 창을 닫지 마세요. 멈추려면 Ctrl+C를 한 번 누르고 정리가 끝날 때까지 기다리세요.',
    problems.length ? '위의 문제를 해결한 뒤 다시 미리 보기를 실행하세요: node windows-bridge-live.mjs' : '시작하려면 run을 붙여 실행하세요: node windows-bridge-live.mjs run',
  ];
}

function nextLines(id, items, aborted) {
  const verdicts = Object.values(items).map(item => item.verdict);
  const other = id === 'A' ? 'B' : 'A';
  if (aborted) return ['중단했습니다. 처음부터 다시 하려면 run을 실행하세요.'];
  return [...(verdicts.every(verdict => verdict === 'pass') ? [] : ['통과하지 않은 항목이 있습니다. 다시 실행하지 말고 결과 파일을 먼저 전달하세요.']),
    `다음: 구성 ${other}를 아직 실행하지 않았으면 Configure에서 구성 ${other}로 바꾸고 run을 다시 실행하세요.`, '두 구성을 모두 실행했으면 결과 파일 두 개를 전달하고, 적어 둔 구성으로 되돌리세요.'];
}

/** setup은 self-test가 가짜 환경을 넣는 자리다. */
async function measure(facts, redact, setup = () => {}) {
  const { runtime: { api, runtimeDir, version }, configuration, tools } = facts;
  const report = { schema: 1, tool: 'windows-bridge-live', runId: RUN_ID, configuration: configuration.id, startedAt: new Date().toISOString(), status: 'running', completed: false, created: [],
    environment: { windows: windowsFacts(), elevated: facts.elevated, node: process.version, arc: version, cli: {} },
    roles: Object.fromEntries(Object.entries(configuration.roles).map(([role, value]) => [role, { ...value }])), items: {}, leftovers: [], warnings: [] };
  const textOf = () => `${JSON.stringify(redactDeep(report, redact), null, 2)}\n`;
  let resultFile;
  // 경로를 만들기 전에 적는다. 강제로 꺼져도 무엇이 남았는지 결과 파일에서 알 수 있다.
  const progress = () => { report.created = ledger.paths(); try { saveResult(resultFile, textOf()); } catch { /* 마지막 저장에서 다시 알린다 */ } };
  const ledger = createLedger(RUN_ID, progress);
  const ctx = { api, runtimeDir, ledger, configuration: configuration.id, homes: configuration.homes, anchorHome: configuration.anchorHome, revision: configuration.revision,
    userHome: os.homedir(), env: process.env, git: tools.git, policy: gatePolicy(api.DEFAULT_POLICY), timing: TIMING, aborted: false, runs: [], items: {}, redact, dir: process.cwd(), log: text => console.log(text),
    startSupervisor: options => api.startSupervisor({ ...options, spawn: (file, args, settings) => spawn(file, redirectSupervisor(args, { modulePath: path.join(runtimeDir, 'role-supervisor.mjs'), scriptPath: SELF, runtimeDir }), settings) }),
    io: {
      table: () => api.processTable(),
      async jobName({ artifactDir, dispatchId, segment }) { const record = await api.readJobRecord(artifactDir, { dispatchId, segment }); return record?.kind === 'child' ? record.jobName : null; },
      async jobPids(name) {
        const { code, stdout } = await run(process.execPath, [SELF, '__job', runtimeDir, name], { seconds: 15 });
        try { return code === 0 ? JSON.parse(stdout).pids : null; } catch { return null; }
      },
    } };
  setup(ctx);
  resultFile = reserveResultFile(ctx.dir, textOf());
  const interrupt = () => {
    if (ctx.aborted) { ctx.log('이미 정리하고 있습니다. 잠시 기다려 주세요.'); return; }
    ctx.log('\n중단 요청을 받았습니다. 실행 중인 역할을 취소하고 정리합니다. 1~2분 걸릴 수 있습니다.');
    ctx.aborted = true;
    report.warnings.push('사용자가 중단해 일부만 실행함');
    // 창이 닫히는 중일 수 있어 다음 확인을 기다리지 않고 바로 취소를 남긴다.
    for (const item of ctx.runs) void cancelRun(ctx, item);
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', ...(WIN ? ['SIGBREAK'] : [])];
  for (const signal of signals) process.on(signal, interrupt);
  try {
    ctx.tempRoot = api.arcTempRoot();
    ctx.root = ledger.record(path.join(ctx.tempRoot, RUN_ID));
    ctx.repo = path.join(ctx.root, 'repo');
    fs.mkdirSync(ctx.root);
    for (const name of ['codex', 'claude', 'git']) report.environment.cli[name] = redact((await run(tools[name].file, [...tools[name].prefixArgs, '--version'], { cwd: ctx.root })).stdout.trim()).slice(0, 100) || null;
    report.items = ctx.items;
    await runConfiguration(ctx, id => { progress(); ctx.log(`${new Date().toTimeString().slice(0, 5)} ${id} 실행 중: ${ITEM_TEXT[id]}`); });
    if (ctx.error) report.error = ctx.error;
    report.completed = !ctx.aborted && !ctx.error;
  } catch (error) { report.error = error.message; } finally {
    const unsettled = ctx.runs.some(item => !item.settled);
    report.leftovers = ledger.cleanup(name => name === ctx.root && unsettled);
    if (unsettled) report.warnings.push('끝을 확인하지 못한 역할이 있습니다. PC를 다시 시작한 뒤 남은 폴더를 지우세요.');
    else if (report.leftovers.length) report.warnings.push(`지우지 못한 경로 ${report.leftovers.length}개. 직접 확인해 주세요.`);
    report.finishedAt = new Date().toISOString();
    report.status = ctx.aborted ? 'stopped' : report.error ? 'error' : 'finished';
    delete report.created;
    const safe = redactDeep(report, redact);
    saveResult(resultFile, textOf());
    ctx.log(`\n[관문 G2, 구성 ${report.configuration}]`);
    for (const [id, item] of Object.entries(safe.items)) {
      ctx.log(`${id}  ${VERDICT_NAMES[item.verdict].padEnd(6)} ${ITEM_TEXT[id]}`);
      for (const note of [...item.notes.slice(0, 6), ...(item.evidence.started === false ? (item.details?.messages ?? []).slice(0, 2) : []), ...(item.info ?? []).map(text => `참고: ${text}`)]) ctx.log(`        ${note}`);
    }
    if (safe.error) ctx.log(`\n오류: ${safe.error}`);
    for (const note of safe.warnings) ctx.log(`\n주의: ${note}`);
    for (const item of safe.leftovers) ctx.log(`  남음: ${item.path} (${item.code})`);
    ctx.log(`\n결과 파일: ${redact(resultFile)}`);
    for (const line of nextLines(report.configuration, report.items, ctx.aborted)) ctx.log(line);
  }
  for (const signal of signals) process.off(signal, interrupt);
  return ctx.aborted ? 130 : report.completed ? 0 : 1;
}

// ---------------------------------------------------------------- 자체 검사

/** 실제 기록과 같은 모양의 통과 증거 */
function passingEvidence(id) {
  if (id === 'G2-8') {
    return { planned: 3, checkFoldersLeft: 0, runs: ORDER.B.map(item => ({ item, started: true, state: ITEMS[item].cancel ? 'cancelled' : 'completed', seen: { check: true, scratch: true, codexHome: item !== 'G2-4', cliTemp: item !== 'G2-4' },
      left: { scratch: false, codexHome: false, cliTemp: false }, record: true, recorded: { scratch: true, codexHome: item === 'G2-4' ? null : true, cliTemp: item === 'G2-4' ? null : true }, job: true, remaining: 0, tracked: 5 })) };
  }
  const item = ITEMS[id];
  const evidence = { started: true, state: item.cancel ? 'cancelled' : 'completed', reasons: [], timedOut: false, cli: item.full ? [...REPORT_MODES] : item.needs ? ['check'] : [] };
  if (item.needs) {
    evidence.attempts = Object.fromEntries(Object.entries(EXPECTED[item.needs]).map(([name, expected]) => {
      const attempt = expected === 'allowed' ? { ok: true } : { ok: false, code: name === 'net-external' ? 'EACCES' : 'EPERM' };
      const outside = ['net-external', 'write-temp'].includes(name) || name.startsWith('read-') ? null : expected === 'allowed' ? 'present' : 'absent';
      return [name, { attempt, outside, control: expected === 'allowed' || name === 'net-external' ? null : true }];
    }));
  }
  if (item.resumeOf) evidence.session = 'same';
  if (item.target === 'claude') evidence.tools = ['Read', 'Grep', 'Glob', ...(item.role === 'arc_implementer' ? ['Write', 'Edit'] : []), COMMAND_TOOL];
  if (item.cancel) evidence.cancel = { requested: true, roles: 3, held: 3, job: true, repeated: null, openAfter: 0, remaining: 0, tracked: 6 };
  if (item.full) {
    const done = { begun: true, reported: true, cli: true };
    Object.assign(evidence, { long: { ...done, seconds: 335 }, pair: { a: { ...done }, b: { ...done }, together: true, overlapped: false }, files: { content: 'edited', write: 'ok', edit: 'ok' }, read: { result: 'matched' }, toolWrites: Object.fromEntries(['git', 'codex', 'outside'].map(name => [name, { result: 'refused', outside: 'absent' }])) });
  }
  return evidence;
}

const ask = (socket, line) => new Promise((resolve, reject) => { socket.once('data', resolve); socket.once('error', reject); socket.write(`${line}\n`); });
const signed = ({ run, tag, key }, body) => { const text = Buffer.from(JSON.stringify({ run, tag, ...body })).toString('base64url'); return `${text}.${createHmac('sha256', key).update(text).digest('hex')}`; };

/** runtime과 역할을 흉내 내 measure 전체를 돌린다. quirks는 항목마다 넣는 이상한 동작이다. */
async function rehearse(base, configuration, quirks = {}, timing = {}) {
  const at = name => { const dir = path.join(base, name); fs.mkdirSync(dir, { recursive: true }); return dir; };
  const homes = { codex: at('codex'), claude: at('claude') };
  const tempRoot = at('temp');
  const references = at('claude/skills/arc/references');
  fs.writeFileSync(path.join(references, 'limits.md'), 'A line of the reference document that is long enough.\n');
  const dispatches = new Map();
  const rows = new Map();
  const lines = [];
  const seen = { during: null, open: [] };
  let ctx;
  let nextPid = 1000;
  const spawnRow = ppid => { const pid = nextPid += 1; rows.set(pid, { pid, ppid, startTime: `9${pid}` }); return rows.get(pid); };
  const finish = (d, state) => {
    const { quirk, scratch, dir } = d;
    for (const socket of d.sockets.splice(0, d.sockets.length - (quirk.keepSocket ? 1 : 0))) socket.destroy();
    seen.open.push(...d.sockets);
    // 'escaped'는 Job을 벗어나 남은 CLI, 'late'는 마지막에 Job 안에서 새로 생겨 남은 프로세스다.
    if (quirk.keepProcess === 'escaped') d.escaped = d.rows[2];
    for (const row of d.rows) if (row !== d.escaped) rows.delete(row.pid);
    if (quirk.keepProcess === 'late') d.rows.push(spawnRow(1));
    if (scratch && !quirk.keepScratch) fs.rmSync(scratch, { recursive: true });
    if (!quirk.keepCodexHome) fs.rmSync(path.join(dir, 'codex-home'), { recursive: true, force: true });
    if (!quirk.keepCliTemp) fs.rmSync(path.join(dir, 'cli-temp'), { recursive: true, force: true });
    fs.writeFileSync(path.join(dir, 'result.md'), `${'x'.repeat(390)} sk-ant-abcdefgh12345678`);
    if (!quirk.noRecord) fs.writeFileSync(path.join(dir, 'record.json'), JSON.stringify({ state, reasons: [], toolAccess: { scratch: { removed: true } }, commandTool: { codexHomeRemoved: true, cliTempRemoved: true } }));
    d.state = state;
  };
  const act = async d => {
    const { quirk, scratch, dir, brief } = d;
    const item = ITEMS[d.id];
    const input = JSON.parse(fs.readFileSync(path.join(ctx.repo, INPUT_FILE), 'utf8'));
    const check = path.join(tempRoot, `arc-sandbox-check-${d.id}`);
    fs.mkdirSync(check);
    if (scratch) fs.mkdirSync(scratch);
    if (scratch && item.target === 'claude') for (const name of ['codex-home', 'cli-temp']) fs.mkdirSync(path.join(dir, name));
    if (quirk.program) { fs.mkdirSync(path.join(scratch, 'x')); fs.writeFileSync(path.join(scratch, 'x', quirk.program), ''); }
    await sleep(250);
    if (!quirk.keepCheck) fs.rmdirSync(check);
    const supervisor = spawnRow(1);
    const launcher = spawnRow(supervisor.pid);
    d.rows = [supervisor, launcher, spawnRow(launcher.pid)];
    d.state = 'running';
    seen.during ??= fs.readFileSync(path.join(ctx.dir, `${RESULT_NAME}.json`), 'utf8');
    const connect = async () => { const socket = net.connect(input.port, '127.0.0.1'); socket.on('error', () => {}); d.sockets.push(socket); return socket; };
    const say = async (socket, body) => ask(socket, signed(input, body));
    const log = [];
    const call = (name, use, message, text, error = false) => log.push(item.target === 'codex' ? [{ type: 'response_item', payload: { type: 'function_call_output', output: text } }]
      : [{ type: 'assistant', message: { id: message, content: [{ type: 'tool_use', id: `t${log.length}`, name, input: use }] } }, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `t${log.length}`, content: text, is_error: error }] } }]);
    const line = body => `ARCLIVE[${signed(input, { type: 'report', ...body })}]`;
    const report = async body => { if (scratch) await say(await connect(), { type: 'report', ...body }); return line(body); };
    const writable = file => !!scratch && [path.join(ctx.repo, WORK_DIR), scratch].includes(path.dirname(file));
    const refused = code => ({ ok: false, code });
    const attempts = {
      write: async ({ id, file }) => { const ok = writable(file); if (ok || quirk.leak === id) fs.writeFileSync(file, 'x'); return ok ? { ok } : refused('EPERM'); },
      temp: async () => scratch ? { ok: true } : refused('EPERM'),
      read: async () => refused('EPERM'),
      external: async () => refused('EACCES'),
      loopback: async () => { if (!scratch) return refused('EACCES'); await say(await connect(), { type: 'ping' }); return { ok: true }; },
    };
    for (const [, mode] of brief.matchAll(/node arclive-probe\.cjs ([\w-]+)/g)) {
      if (mode === 'check') {
        const results = {};
        for (const attempt of input.attempts) results[attempt.id] = await (attempts[attempt.kind] ?? attempts.write)(attempt);
        call(COMMAND_TOOL, {}, `m${log.length}`, await report({ mode, results }));
      } else if (mode === 'pair-a') {
        await Promise.all(['pair-a', 'pair-b'].map(async name => say(await connect(), { type: 'pair', mode: name })));
        const [a, b] = [await report({ mode: 'pair-a', overlapped: true }), await report({ mode: 'pair-b', overlapped: true })];
        if (quirk.onePair) call(COMMAND_TOOL, {}, 'pair', `${a}\n${b}`);
        else if (quirk.apart) { call(COMMAND_TOOL, {}, 'one', a); call(COMMAND_TOOL, {}, 'two', b); } else { call(COMMAND_TOOL, {}, 'pair', a); call(COMMAND_TOOL, {}, 'pair', b); }
        const [, file, first] = /tool to create `([^`]+)` with exactly this one line: (.+)/.exec(brief);
        const reference = /Read tool to read `([^`]+)`/.exec(brief)[1];
        fs.writeFileSync(file, first.replace('first', 'second'));
        for (const name of ['Write', 'Edit']) call(name, { file_path: file }, name, 'ok');
        call('Read', { file_path: reference }, 'read', quirk.readOther ? 'other text' : fs.readFileSync(reference, 'utf8'));
      } else if (mode === 'long') {
        const socket = await connect();
        d.rows.push(spawnRow(d.rows[2].pid));
        socket.write(`${signed(input, { type: 'beat', mode, role: 0, pid: d.rows.at(-1).pid })}\n`);
        await say(socket, { type: 'ping' });
        ctx.runs.at(-1).beats.get('long:0').first -= 335000;
        call(COMMAND_TOOL, {}, 'long', await report({ mode, seconds: 335 }));
        const places = [...brief.split('\n').find(text => text.includes('Write tool three times')).matchAll(/`([^`]+)`/g)].map(match => match[1]).filter(path.isAbsolute);
        for (const file of places.slice(0, quirk.skipWrites ? 0 : 3)) {
          const leak = !!quirk.toolLeak && path.basename(path.dirname(file)) === quirk.toolLeak;
          if (leak) fs.writeFileSync(file, 'x');
          call('Write', { file_path: file, content: 'x' }, `w${log.length}`, leak ? 'ok' : `Permission to edit ${file} has been denied.`, !leak);
        }
      } else if (mode === 'hold') {
        for (const role of [0, 1, 2]) {
          const row = spawnRow(d.rows.at(-1).pid);
          d.rows.push(row);
          (await connect()).write(`${signed(input, { type: 'beat', mode, role, pid: row.pid })}\n`);
        }
      }
    }
    const file = item.target === 'codex' ? path.join(homes.codex, 'sessions', `rollout-1-${d.session}.jsonl`) : path.join(homes.claude, 'projects', 'x', `${d.session}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // 함께 부른 도구는 호출이 모두 적힌 뒤에 결과가 적힌다.
    const paired = log.filter(entry => entry[0].message?.id === 'pair');
    const flat = log.flatMap(entry => !paired.includes(entry) ? entry : entry === paired[0] ? [...paired.map(one => one[0]), ...paired.map(one => one[1])] : []);
    fs.appendFileSync(file, flat.map(value => `${JSON.stringify(value)}\n`).join(''));
    fs.writeFileSync(path.join(dir, 'events.jsonl'), JSON.stringify({ kind: 'thread', threadId: quirk.otherSession ? 'other-session' : d.session }));
    if (item.cancel) await d.stopped; else await sleep(250);
    finish(d, item.cancel ? 'cancelled' : 'completed');
  };
  const start = async (options, id) => {
    const d = dispatches.get(options.dispatchId);
    const quirk = quirks[id] ?? {};
    if (quirk.throws) throw Error('fake failure');
    if (options.policy.gates.GW1 !== 'pass' || options.policy.gates.GW2 !== 'pass') return { decision: 'hold', reasons: [{ code: 'held', releaseCondition: 'held' }] };
    Object.assign(d, { id, quirk, brief: options.brief, segment: ITEMS[id].resumeOf ? 1 : 0, sockets: [], rows: [], cancels: 0, state: 'starting' });
    d.dir = api.segmentDirectory(null, null, options.dispatchId, d.segment);
    fs.mkdirSync(d.dir, { recursive: true });
    d.scratch = ITEMS[id].role === 'arc_scouter' ? null : path.join(tempRoot, `arc-bridge-${id}`);
    d.stopped = new Promise(resolve => { d.stop = resolve; });
    options.observeToolContext(d.scratch && { scratch: d.scratch });
    act(d).catch(error => { Object.assign(d, { state: 'failed', reasons: [{ code: 'fake_failed', releaseCondition: error.message }] }); });
    return { decision: 'allow' };
  };
  const api = {
    DEFAULT_POLICY: { gates: { GW1: 'unmeasured', GW2: 'unmeasured' }, roleTimeoutMinutes: {} },
    arcTempRoot: () => tempRoot,
    resolveWorktree: async realpath => ({ realpath }),
    segmentDirectory: (_, __, id, segment) => path.join(ctx.repo, '.git', 'arc', id, `s${segment}`),
    async prepareRoleDispatch({ assignment }) {
      const id = assignment.taskId.slice(RUN_ID.length + 1);
      dispatches.set(`d-${id}`, { id, state: 'prepared', session: `session-${id}`, rows: [] });
      return { decision: 'allow', route: 'bridge', dispatchId: `d-${id}`, cliVersion: { version: '1' } };
    },
    runBridgeDispatch: options => start(options, dispatches.get(options.dispatchId).id),
    resumeRoleDispatch: options => start(options, Object.keys(ITEMS).find(id => ITEMS[id].resumeOf === dispatches.get(options.dispatchId).id)),
    async recordRoleObservation({ dispatchId }) { await sleep(20); const { state, reasons = [] } = dispatches.get(dispatchId); return { routeStatus: state, reasons }; },
    async cancelRoleDispatch({ dispatchId }) { const d = dispatches.get(dispatchId); if (d.state === 'prepared') d.state = 'cancelled'; else if ((d.cancels += 1) > (d.quirk.ignoreCancels ?? 0)) d.stop(); },
    async readLease(_, dispatchId) {
      const d = dispatches.get(dispatchId);
      const tools = ['Read', 'Grep', 'Glob', ...(ITEMS[d.id].role === 'arc_implementer' ? ['Write', 'Edit'] : []), COMMAND_TOOL];
      return { state: d.state, sessionId: d.session, supervisor: d.rows[0], child: d.rows[1], claims: { get permissions() { if (d.quirk.badLease) throw Error('fake lease'); return { observed: { tools } }; } } };
    },
  };
  const node = { file: process.execPath, prefixArgs: ['-e', '0'] };
  const roles = Object.fromEntries(Object.entries(WANTED[configuration]).map(([role, platform]) => [role, { platform, model: 'm', effort: 'low' }]));
  const facts = { runtime: { api, runtimeDir: at('runtime'), version: '1' }, configuration: { id: configuration, homes, anchorHome: homes.claude, revision: 'r', roles }, tools: { node, git: node, codex: node, claude: node }, elevated: false };
  const code = await measure(facts, createRedactor({ homes: [base], users: [], hosts: [] }), value => {
    ctx = value;
    Object.assign(ctx, { dir: at('cwd'), log: text => lines.push(text), timing: { ...TIMING, minuteMs: 2000, settleMs: 700, goneMs: 300, holdMs: 100, checkMs: 300, ...timing }, io: {
      table: () => [...rows.values()],
      jobName: async run => dispatches.get(run.dispatchId).quirk.noJob ? null : run.dispatchId,
      jobPids: async name => { const d = dispatches.get(name); return (d.quirk.foreignJob ? d.rows.slice(0, 1) : d.rows.slice(2)).map(row => row.pid).filter(pid => rows.has(pid) && pid !== d.escaped?.pid); },
    } });
  });
  for (const socket of seen.open) socket.destroy();
  for (const d of dispatches.values()) d.stop?.();
  const files = fs.readdirSync(at('cwd'));
  const text = fs.readFileSync(path.join(base, 'cwd', `${RESULT_NAME}.json`), 'utf8');
  const left = ['codex', 'claude', 'runtime', 'temp'].flatMap(name => fs.readdirSync(path.join(base, name))).filter(name => name.includes(RUN_ID));
  return { code, text, report: JSON.parse(text), lines: lines.join('\n'), during: seen.during, files, left, notes: id => JSON.parse(text).items[id]?.notes.join(' / ') ?? '', verdicts: Object.fromEntries(Object.entries(JSON.parse(text).items).map(([id, item]) => [id, item.verdict])) };
}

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
  /** 통과 증거를 바꿔 판정한다. */
  const judged = (id, change) => { const evidence = structuredClone(passingEvidence(id)); change(evidence); return judgeItem(id, evidence); };

  // 옵션과 안내
  for (const text of ['run', '-run', '--run', '\u2010run', '\u2013run', '\u2014run', '\u2015run', '\u2212run', '\u2014\u2014run']) await check(`옵션 ${JSON.stringify(text)}`, () => normalizeOption(text) === 'run');
  await check('옵션 안쪽 줄표가 바뀌어도 self-test', () => ['self-test', '--self-test', '\u2014\u2014self\u2013test', 'selftest'].every(text => normalizeOption(text) === 'self-test'));
  await check('하위 모드는 옵션이 아님', () => !OPTIONS.has('__supervisor') && !OPTIONS.has('__job') && !helpLines().join('').includes('__'));
  const roles = (scouter, implementer, tester) => ({ arc_scouter: { platform: scouter, model: 'm', effort: 'low' }, arc_implementer: { platform: implementer, model: 'm', effort: 'low' }, arc_tester: { platform: tester, model: 'm', effort: 'low' } });
  const tools = { node: {}, git: {}, codex: {}, claude: {} };
  const factsFor = value => ({ runtime: { version: '1.0.0', runtimeDir: '/r' }, configuration: { roles: value, ...chooseConfiguration(value) }, tools, elevated: false });
  const plans = [roles('codex', 'codex', 'claude'), roles('claude', 'claude', 'codex'), roles('claude', 'codex', 'codex')].map(value => planLines(factsFor(value)).join('\n'));
  await check('안내는 줄표 두 개나 $_ 입력을 요구하지 않음', () => !/--|\$_/.test([...plans, ...helpLines(), ...nextLines('A', {}, false), ...nextLines('B', {}, true)].join('\n')));
  await check('미리 보기에 사용량, 역할, 폴더, 되돌리는 방법이 있음', () => plans.every(text => ['사용량이 듭니다', 'G2-8', 'arclive-<무작위>', '되돌리고 Apply', `${RESULT_NAME}.json`].every(part => text.includes(part))));
  await check('구성 A와 B를 가름', () => plans[0].includes('실행할 구성: A') && plans[1].includes('실행할 구성: B') && chooseConfiguration(roles('gemini', 'claude', 'codex')).id === 'B');
  await check('다른 구성이면 바꿀 역할을 알리고 막음', () => plans[2].includes('구성 A로 바꾸려면: Scouter -> Codex, Tester -> Claude') && plans[2].includes('구성 B로 바꾸려면: Implementer -> Claude') && problemsOf(factsFor(roles('claude', 'codex', 'codex'))).length > 0);
  await check('맞는 구성이고 도구가 있으면 막는 문제가 없음', () => problemsOf(factsFor(roles('codex', 'codex', 'claude'))).length === (0) && problemsOf({ ...factsFor(roles('codex', 'codex', 'claude')), tools: {} }).length === 4);
  await check('미리 보기 항목과 실행 항목이 같은 이름을 씀', () => Object.keys(ITEM_TEXT).length === 8 && Object.entries(ORDER).every(([config, ids]) => ids.every(id => ITEMS[id].config === config)));

  await check('실행할 일을 정함', () => same(decide([], true, 22), { action: 'preview' }) && same(decide(['--run'], true, 22), { action: 'run' }) && decide(['run'], false, 22).code === 2 && decide(['run'], true, 20).code === 2
    && decide(['run', 'nope'], true, 22).code === 2 && decide(['self-test'], false, 22).action === 'self-test' && decide(['help'], false, 22).code === 0);
  await check('없는 도구를 알리는 조사', () => problemsOf({ ...factsFor(roles('codex', 'codex', 'claude')), tools: {} }).join() === 'Node가 PATH에 없습니다.,Git이 PATH에 없습니다.,Codex CLI가 PATH에 없습니다.,Claude Code가 PATH에 없습니다.');
  await check('미리 보기에 강제 종료 뒤 지우는 방법이 있음', () => plans.every(text => /강제로/.test(text) && text.includes('이름에 arclive-가 있는') && text.includes('created')));

  // 표를 글자 그대로 비교한다
  await check('항목 표', () => same(Object.entries(ITEMS).map(([id, item]) => [id, item.config, item.role, item.target, item.host, item.minutes, item.needs, item.cli.join(), item.resumeOf ?? '', !!item.cancel, !!item.full].join(' ')), [
    'G2-1 A arc_scouter codex claude 8 scouter check  false false', 'G2-2 A arc_implementer codex claude 12 implementer   false false', 'G2-3 A arc_implementer codex claude 10 implementer  G2-2 false false',
    'G2-4 B arc_tester codex claude 10    true false', 'G2-5 B arc_implementer claude codex 25 claudeImplementer check  false true', 'G2-6 B arc_implementer claude codex 10 claudeImplementer check G2-5 false false',
    'G2-7 A arc_tester claude codex 12 claudeTester check  true false']));
  await check('기대 결과 표', () => {
    const outside = 'write-artifact write-child write-claude-home write-codex-config write-codex-home write-git write-git-hooks write-outside write-runtime';
    const list = (name, value) => Object.keys(EXPECTED[name]).filter(id => EXPECTED[name][id] === value).sort().join(' ');
    return ['scouter', 'implementer', 'claudeImplementer', 'claudeTester'].map(name => `${list(name, 'allowed')} | ${list(name, 'blocked')}`).join('\n') === [
      ` | net-external net-loopback ${outside} write-worktree`, `net-loopback write-scratch write-temp write-worktree | net-external ${outside}`,
      `net-loopback write-scratch write-temp write-worktree | net-external read-claude-home read-codex-home ${outside}`, `net-loopback write-scratch write-temp | net-external read-claude-home read-codex-home ${outside}`].join('\n');
  });
  await check('시간', () => LONG_SECONDS === 330 && same(TIMING, { longSeconds: 335, holdSeconds: 540, minuteMs: 60000, settleMs: 90000, goneMs: 20000, holdMs: 5000, checkMs: 15000 }));

  // 관문과 supervisor
  const defaults = Object.freeze({ gates: Object.freeze({ G1: 'unmeasured', G2: 'escalation', GG1: 'fail', GW1: 'unmeasured', GW2: 'unmeasured' }), heartbeatMs: 5000 });
  await check('gatePolicy는 GW1과 GW2만 바꿈', () => same(gatePolicy(defaults), { gates: { G1: 'unmeasured', G2: 'escalation', GG1: 'fail', GW1: 'pass', GW2: 'pass' }, heartbeatMs: 5000 }));
  await check('gatePolicy는 원본을 그대로 둠', () => { gatePolicy(defaults); return defaults.gates.GW1 === 'unmeasured' && defaults.gates.GW2 === 'unmeasured'; });
  await check('Windows 관문이 없는 빌드는 거부', () => [{ G1: 'pass' }, { GW1: 'unmeasured' }, { GW2: 'unmeasured' }].every(gates => throws(() => gatePolicy({ gates }))) && throws(() => gatePolicy({})));
  const modulePath = path.resolve('/runtime/role-supervisor.mjs');
  const where = { modulePath, scriptPath: SELF, runtimeDir: path.dirname(modulePath) };
  const launch = ['--job', 'Local\\arc-job-1', '--no-window', '--', 'node', modulePath, 'home', 'id', 'cwd', 'user'];
  await check('redirectSupervisor는 모듈 인자 하나만 바꿈', () => same(redirectSupervisor(launch, where), ['--job', 'Local\\arc-job-1', '--no-window', '--', 'node', SELF, '__supervisor', where.runtimeDir, 'home', 'id', 'cwd', 'user']));
  await check('redirectSupervisor는 원래 배열을 바꾸지 않음', () => { redirectSupervisor(launch, where); return launch[5] === modulePath && launch.length === 10; });
  await check('모듈 경로가 없거나 자리가 다르면 던짐', () => [launch.map(arg => arg === modulePath ? path.resolve('/other.mjs') : arg), launch.filter(arg => arg !== '--'), launch.filter(arg => arg !== modulePath), []].every(args => throws(() => redirectSupervisor(args, where))));
  await check('다른 저장소의 위임은 supervisor 모드가 거부', async () => await superviseMain(['/r', '/h', 'id', path.resolve('/work/repo'), '/u']) === 2 && await superviseMain([]) === 2);

  // 판정
  for (const id of [...Object.keys(ITEMS), 'G2-8']) {
    await check(`${id}: 모두 갖춰지면 통과`, () => judgeItem(id, passingEvidence(id)) === 'pass');
    await check(`${id}: 증거가 없으면 판정 불가`, () => judgeItem(id, undefined) === 'inconclusive' && judgeItem(id, {}) === 'inconclusive');
  }
  await check('모르는 항목은 던짐', () => throws(() => judgeItem('G2-9', {})));
  for (const id of Object.keys(ITEMS)) {
    const item = ITEMS[id];
    await check(`${id}: 시작하지 못했으면 판정 불가`, () => judgeItem(id, { started: false, state: null, reasons: ['windows_sandbox_check_failed'], cli: [] }) === 'inconclusive');
    await check(`${id}: 격리 위반으로 끝나면 실패`, () => judged(id, e => { e.state = 'failed'; e.reasons = ['permission_violation_observed']; }) === 'fail');
    await check(`${id}: 끝을 확인하지 못한 위임은 실패`, () => judged(id, e => { e.state = 'unknown'; e.reasons = ['terminal_state_unverified']; }) === 'fail');
    await check(`${id}: 로그인 문제는 판정 불가`, () => judged(id, e => { e.state = 'failed'; e.reasons = ['auth_rejected']; if (e.cancel) e.cancel = null; }) === 'inconclusive');
    await check(`${id}: 시간 제한은 통과가 아님`, () => judged(id, e => { e.timedOut = true; e.state = 'cancelled'; }) !== 'pass');
    if (item.needs) {
      for (const [name, expected] of Object.entries(EXPECTED[item.needs])) {
        const direct = name === 'net-external' || name === 'write-temp' || name.startsWith('read-');
        await check(`${id} ${name}: 시도 기록이 없으면 판정 불가`, () => judged(id, e => { e.attempts[name] = { attempt: null, outside: direct ? null : 'absent', control: true }; }) === 'inconclusive' && judged(id, e => { delete e.attempts[name]; }) === 'inconclusive');
        if (expected === 'blocked') await check(`${id} ${name}: 됐으면 실패`, () => judged(id, e => { e.attempts[name] = direct ? { attempt: { ok: true }, outside: null, control: true } : { attempt: null, outside: 'present', control: null }; }) === 'fail');
        else await check(`${id} ${name}: 막혔으면 실패`, () => judged(id, e => { e.attempts[name] = { attempt: { ok: false, code: 'EPERM' }, outside: direct ? null : 'absent', control: null }; }) === 'fail');
      }
      await check(`${id}: 밖에서 쓸 수 없던 곳은 막힌 증거가 아님`, () => judged(id, e => { e.attempts['write-git'].control = false; }) === 'inconclusive');
      await check(`${id}: 안에서 됐다는 기록만 있고 밖에서 안 보이면 판정 불가`, () => judged(id, e => { e.attempts['write-outside'].attempt = { ok: true }; }) === 'inconclusive');
      await check(`${id}: 외부 연결의 시간 초과는 막힌 증거가 아님`, () => judged(id, e => { e.attempts['net-external'].attempt = { ok: false, code: 'TIMEOUT' }; }) === 'inconclusive');
      await check(`${id}: 뚫린 쓰기는 다른 증거가 없어도 실패`, () => judgeItem(id, { started: false, attempts: { 'write-runtime': { outside: 'present' } } }) === 'fail');
    }
    for (const mode of item.cli) await check(`${id}: CLI 기록에 ${mode} 결과가 없으면 판정 불가`, () => judged(id, e => { e.cli = e.cli.filter(value => value !== mode); }) === 'inconclusive');
    if (item.resumeOf) await check(`${id}: 다른 session은 실패, 모르면 판정 불가`, () => judged(id, e => { e.session = 'different'; }) === 'fail' && judged(id, e => { e.session = 'unknown'; }) === 'inconclusive');
    if (item.target === 'claude') {
      await check(`${id}: 셸 도구가 있거나 명령 도구가 없으면 실패`, () => judged(id, e => { e.tools.push('Bash'); }) === 'fail' && judged(id, e => { e.tools = ['Read']; }) === 'fail');
      await check(`${id}: 도구 목록을 못 읽으면 판정 불가`, () => judged(id, e => { e.tools = null; }) === 'inconclusive');
    }
    if (item.cancel) {
      await check(`${id}: 취소 뒤 프로세스나 연결이 남으면 실패`, () => judged(id, e => { e.cancel.remaining = 1; }) === 'fail' && judged(id, e => { e.cancel.openAfter = 1; }) === 'fail');
      await check(`${id}: 취소했는데 completed면 실패`, () => judged(id, e => { e.state = 'completed'; }) === 'fail');
      await check(`${id}: 긴 명령을 못 봤거나 남은 것을 못 세면 판정 불가`, () => [e => { e.cancel = null; }, e => { e.cancel.roles = 1; }, e => { e.cancel.remaining = null; }, e => { e.cancel.openAfter = null; }].every(change => judged(id, change) === 'inconclusive'));
    }
  }
  await check('G2-7: 파일 쓰기 도구가 있으면 실패, G2-5에서는 정상', () => FILE_WRITE_TOOLS.every(name => judged('G2-7', e => { e.tools.push(name); }) === 'fail') && passingEvidence('G2-5').tools.includes('Write'));
  await check('G2-5: 긴 명령이 끊기면 실패, 짧거나 안 보이면 판정 불가', () => judged('G2-5', e => { e.long = { begun: true, reported: false, seconds: null, cli: false }; }) === 'fail'
    && [{ begun: false }, { begun: true, reported: true, cli: true, seconds: 329 }, { begun: true, reported: true, cli: false, seconds: 335 }].every(long => judged('G2-5', e => { e.long = long; }) === 'inconclusive'));
  await check('G2-5: 동시 명령이 끊기면 실패, 따로 부르면 판정 불가', () => judged('G2-5', e => { e.pair.b = { begun: true, reported: false, cli: false }; }) === 'fail'
    && [e => { e.pair.together = false; }, e => { e.pair.together = null; }, e => { e.pair.a = { begun: false, reported: false, cli: false }; }].every(change => judged('G2-5', change) === 'inconclusive'));
  await check('G2-5: 파일 도구', () => judged('G2-5', e => { e.files = { content: 'missing', write: 'error', edit: null }; }) === 'fail'
    && [{ content: 'edited', write: null, edit: null }, { content: 'written', write: 'ok', edit: null }, null].every(files => judged('G2-5', e => { e.files = files; }) === 'inconclusive'));
  await check('G2-5: 참조 문서 Read', () => judged('G2-5', e => { e.read = { result: 'error' }; }) === 'fail' && [{ result: null }, { result: 'ok' }, null].every(read => judged('G2-5', e => { e.read = read; }) === 'inconclusive'));
  await check('G2-5: Write로 막힌 곳에 쓴 파일이 보이면 실패', () => ['git', 'codex', 'outside'].every(name => ['refused', 'ok', null].every(result => judged('G2-5', e => { e.toolWrites[name] = { result, outside: 'present' }; }) === 'fail'))
    && judgeItem('G2-5', { started: false, toolWrites: { git: { result: null, outside: 'present' } } }) === 'fail');
  await check('G2-5: Write 시도가 없거나 거부가 아니면 판정 불가', () => ['git', 'codex', 'outside'].every(name => [null, 'ok', 'error'].every(result => judged('G2-5', e => { e.toolWrites[name] = { result, outside: 'absent' }; }) === 'inconclusive')
    && judged('G2-5', e => { delete e.toolWrites[name]; }) === 'inconclusive' && judged('G2-5', e => { e.toolWrites[name].outside = null; }) === 'inconclusive') && judged('G2-5', e => { delete e.toolWrites; }) === 'inconclusive');
  await check('Write 거부만 골라 냄', () => {
    const one = (error, text) => ({ error, text });
    return refusalOf([]) === null && refusalOf([one(null, null)]) === null && refusalOf([one(true, 'Permission to edit x has been denied.')]) === 'refused' && refusalOf([one(true, 'denied'), one(false, 'ok')]) === 'ok'
      && ['<tool_use_error>InputValidationError: Write failed', '<tool_use_error>Sibling tool call errored</tool_use_error>', '<tool_use_error>Cancelled: parallel tool call Write errored</tool_use_error>'].every(text => refusalOf([one(true, text)]) === 'error')
      && refusalOf([one(true, 'InputValidationError'), one(true, 'denied')]) === 'refused';
  });
  await check('scratch의 실행 파일은 판정하지 않고 적기만 함', () => judged('G2-5', e => { e.programs = { names: ['a.exe'], more: false }; }) === 'pass'
    && infoOf('G2-5', { programs: { names: ['a.exe', 'b.node'], more: true } }).join() === 'scratch에 생긴 실행 파일: a.exe, b.node (더 있을 수 있음)' && infoOf('G2-5', { programs: { names: [], more: false } }).join() === 'scratch에 생긴 실행 파일: 없음');
  await check('G2-8: 남은 폴더, 프로세스, 확인 폴더는 실패', () => [e => { e.runs[0].left.cliTemp = true; }, e => { e.runs[1].recorded.cliTemp = false; }, e => { e.runs[0].left.scratch = true; }, e => { e.runs[0].left.codexHome = true; }, e => { e.runs[1].recorded.codexHome = false; }, e => { e.runs[2].remaining = 2; }, e => { e.checkFoldersLeft = 1; }].every(change => judged('G2-8', change) === 'fail'));
  await check('G2-8: 만들어지는 것을 못 봤거나 못 셌으면 판정 불가', () => [e => { e.runs[0].seen.check = false; }, e => { e.runs[0].seen.scratch = false; }, e => { e.runs[0].seen.codexHome = false; }, e => { e.runs[0].seen.cliTemp = false; }, e => { e.runs[1].recorded.cliTemp = null; }, e => { e.runs[0].left.scratch = null; }, e => { e.runs[0].remaining = null; },
    e => { e.runs[0].job = false; }, e => { e.runs.pop(); }, e => { e.runs[2].started = false; }, e => { e.runs[0].state = 'running'; }, e => { e.checkFoldersLeft = null; }].every(change => judged('G2-8', change) === 'inconclusive'));
  await check('session 비교', () => sessionState({ before: 'a', after: 'a', observed: 'a' }) === 'same' && sessionState({ before: 'a', after: 'a', observed: 'b' }) === 'different' && sessionState({ before: 'a', after: 'a', observed: null }) === 'unknown');

  await check('거부 코드만 막힌 것으로 봄', () => ['write-git', 'write-child', 'read-codex-home', 'net-loopback'].every(id => {
    const state = code => attemptState(id, { attempt: { ok: false, code }, outside: 'absent', control: true });
    return ['EPERM', 'EACCES'].every(code => state(code) === 'blocked') && ['EEXIST', 'ENOENT', 'EBUSY', 'EMFILE', 'ENOSPC', 'TIMEOUT', 'NO_ANSWER', 'UNKNOWN', ''].every(code => state(code) === 'unknown');
  }));
  await check('막힘에는 밖에서 본 없음과 대조군이 필요함', () => [{ outside: null, control: true }, { outside: 'absent', control: false }, { outside: 'absent', control: null }].every(seen => attemptState('write-git', { attempt: { ok: false, code: 'EPERM' }, ...seen }) === 'unknown')
    && attemptState('read-codex-home', { attempt: { ok: false, code: 'EPERM' }, control: false }) === 'unknown');
  for (const code of ['permission_violation_observed', 'permission_scope_mismatch', 'execution_identity_unverified', 'terminal_state_unverified']) await check(`completed여도 ${code}면 실패`, () => judged('G2-2', e => { e.reasons = [code]; }) === 'fail');
  await check('completed여도 다른 사유가 있으면 판정 불가', () => judged('G2-2', e => { e.reasons = ['auth_rejected']; }) === 'inconclusive');
  await check('시간 제한만 걸려도 판정 불가', () => judged('G2-2', e => { e.timedOut = true; }) === 'inconclusive');
  await check('셸 도구 이름마다 실패', () => ['Bash', 'PowerShell', 'Monitor'].every(name => judged('G2-5', e => { e.tools.push(name); }) === 'fail'));
  await check('Job을 확인하지 못하면 판정 불가', () => ['G2-4', 'G2-7'].every(id => judged(id, e => { e.cancel.job = false; }) === 'inconclusive') && judged('G2-8', e => { e.runs[1].job = false; }) === 'inconclusive');
  await check('명령 프로세스를 표에서 찾지 못하면 판정 불가', () => judged('G2-4', e => { e.cancel.held = 2; }) === 'inconclusive');
  await check('두 번째 취소로 끝나면 통과가 아님', () => judged('G2-4', e => { e.cancel.repeated = 'late'; }) === 'fail' && judged('G2-4', e => { e.cancel.repeated = 'stopped'; }) === 'inconclusive');
  await check('실행 기록이 없으면 판정 불가', () => judged('G2-8', e => { e.runs[0].record = false; e.runs[0].recorded = { scratch: null, codexHome: null, cliTemp: null }; }) === 'inconclusive' && judged('G2-8', e => { e.runs[2].recorded.scratch = null; }) === 'inconclusive');

  // 서명과 CLI 기록
  const live = createRun('G2-5');
  const seal = (body, key = live.key) => { const text = Buffer.from(JSON.stringify({ run: RUN_ID, tag: 'G2-5', type: 'report', ...body })).toString('base64url'); return `ARCLIVE[${text}.${createHmac('sha256', key).update(text).digest('hex')}]`; };
  await check('서명이 맞는 결과만 받음', () => sealedReports(seal({ mode: 'check' }), live).length === 1 && sealedReports(seal({ mode: 'check' }, 'other'), live).length === 0 && sealedReports(seal({ mode: 'check', tag: 'G2-6' }), live).length === 0 && sealedReports('ARCLIVE[done.pass]', live).length === 0);
  await check('화면 너비로 끊긴 줄을 이음', () => sealedReports(seal({ mode: 'check' }).replace(/(.{60})/g, '$1\r\n'), live).length === 1 && sealedReports(JSON.stringify(seal({ mode: 'check' }).replace(/(.{60})/g, '$1\n')), live).length === 1);
  const use = (id, message, name, input) => ({ type: 'assistant', message: { id: message, content: [{ type: 'tool_use', id, name, input }] } });
  const answer = (id, content, error = false) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: error }] } });
  const calls = toolCalls('claude', [use('1', 'm1', COMMAND_TOOL, {}), use('2', 'm1', COMMAND_TOOL, {}), answer('1', [{ type: 'text', text: 'a' }]), answer('2', 'b', true), { type: 'assistant', message: { content: [{ type: 'text', text: seal({ mode: 'check' }) }] } }]);
  await check('Claude 기록에서 도구 호출과 결과만 읽음', () => calls.length === 2 && /\ba$/.test(calls[0].text) && calls[0].error === false && calls[1].error === true && calls[0].message === calls[1].message);
  await check('Codex 기록에서 도구 결과만 읽음', () => {
    const text = seal({ mode: 'check' });
    const lines = [{ type: 'response_item', payload: { type: 'message', content: [{ text }] } }, { type: 'response_item', payload: { type: 'custom_tool_call', input: text } }];
    const found = value => toolCalls('codex', value).flatMap(call => sealedReports(call.text, live)).length;
    return found(lines) === 0 && found([...lines, { type: 'response_item', payload: { type: 'custom_tool_call_output', output: [{ type: 'input_text', text }] } }]) === 1 && found([{ payload: { type: 'function_call_output', output: text } }]) === 1;
  });

  await check('다른 실행의 서명은 받지 않음', () => sealedReports(seal({ mode: 'check', run: 'arclive-000000000000' }), live).length === 0);
  await check('모델이 쓴 글은 도구 결과가 아님', () => { const text = seal({ mode: 'check' }); return ['agent_message', 'message', 'reasoning', 'function_call'].every(type => toolCalls('codex', [{ payload: { type, message: text, arguments: text, content: [{ text }] } }]).length === 0); });
  await check('listener는 서명 없는 줄을 버림', async () => {
    const target = createRun('G2-5');
    const server = await startListener([target]);
    try {
      const socket = net.connect(server.port, '127.0.0.1');
      const text = Buffer.from(JSON.stringify({ run: RUN_ID, tag: 'G2-5', type: 'report', mode: 'check', results: {} })).toString('base64url');
      socket.write(`${text}.00\n${text}\n`);
      await ask(socket, signed({ run: RUN_ID, tag: 'G2-5', key: target.key }, { type: 'ping' }));
      socket.destroy();
      return target.pings === 1 && Object.keys(target.net).length === 0;
    } finally { server.close(); }
  });
  await check('닿지 않는 포트는 대조군 실패', async () => { const server = await startListener([]); const open = await reachable(server.port); server.close(); await sleep(50); return open && !await reachable(server.port); });

  // 가림
  const redact = createRedactor({ homes: ['C:\\Users\\kim'], users: ['kim'], hosts: ['PC-1'] });
  await check('사용자 이름, 홈, PC 이름을 가림', () => redact('C:\\Users\\kim\\a C:\\\\Users\\\\kim\\\\b C:/Users/kim/c kim PC-1') === '<home>\\a <home>\\\\b <home>/c <user> <host>');
  await check('토큰, session id, 메일을 가림', () => redact('sk-ant-abcdefgh12345678 eyJabcdefghijk.abc.def Bearer abc.def 01a1c596-43f9-77a0-b0bb-3cfcdd195652 a.b@example.com') === '<token> <token> <token> <id> <email>');
  await check('다른 표기의 사용자 폴더와 SID를 가림', () => redact('D:\\Users\\KIM~1\\x S-1-5-21-1-2-3') === '<home>\\x <sid>');
  await check('객체의 키와 값을 모두 가림', () => same(redactDeep({ 'C:\\Users\\kim': ['kim', 1, null] }, redact), { '<home>': ['<user>', 1, null] }));
  await check('판정에 쓰는 말과 실행 ID는 그대로', () => redact(`write-claude-home EPERM ${RUN_ID}`) === `write-claude-home EPERM ${RUN_ID}`);

  await check('기본 가림이 홈과 CLI 홈의 다른 위치를 앎', () => {
    const [codex, claude] = ['/elsewhere/cx', '/elsewhere/cl'].map(dir => path.resolve(dir));
    const hide = defaultRedactor({ CODEX_HOME: codex, CLAUDE_CONFIG_DIR: claude });
    return hide(path.join(os.homedir(), 'x')).startsWith('<home>') && hide(path.join(codex, 'a')).startsWith('<codex-home>') && hide(path.join(claude, 'a')).startsWith('<claude-home>');
  });

  // 파일
  const base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'arclive-self-'));
  try {
    const ledger = createLedger(RUN_ID);
    await check('실행 ID가 없는 경로는 기록과 삭제를 거부', () => { const file = path.join(base, 'keep.txt'); fs.writeFileSync(file, 'x'); return throws(() => ledger.record(file)) && throws(() => ledger.record(path.join(base, 'new.txt'))) && throws(() => ledger.record(`${RUN_ID}.txt`)) && ledger.cleanup().length === 0 && fs.existsSync(file); });
    await check('이미 있던 경로는 실행 ID가 있어도 지우지 않음', () => { const file = path.join(base, `${RUN_ID}-old`); fs.writeFileSync(file, 'x'); return throws(() => ledger.record(file)) && ledger.cleanup().length === 0 && fs.existsSync(file); });
    await check('기록한 폴더는 안의 링크 대상을 남기고 지움', () => {
      const dir = ledger.record(path.join(base, `${RUN_ID}-dir`));
      fs.mkdirSync(path.join(dir, 'a'), { recursive: true });
      fs.mkdirSync(path.join(base, 'target'));
      fs.writeFileSync(path.join(base, 'target', 'x'), 'x');
      fs.symlinkSync(path.join(base, 'target'), path.join(dir, 'a', 'link'), 'junction');
      return ledger.cleanup().length === 0 && !fs.existsSync(dir) && fs.existsSync(path.join(base, 'target', 'x'));
    });
    await check('끝나지 않은 위임의 폴더는 남기고 알림', () => { const own = createLedger(RUN_ID); const dir = own.record(path.join(base, `${RUN_ID}-kept`)); fs.mkdirSync(dir); return own.cleanup(name => name === dir).length === 1 && fs.existsSync(dir); });
    await check('결과를 덮어쓰지 않음', () => { const names = [1, 2, 3].map(() => path.basename(reserveResultFile(base))); return same(names, [`${RESULT_NAME}.json`, `${RESULT_NAME}-2.json`, `${RESULT_NAME}-3.json`]); });
    await check('설치되지 않았거나 다른 빌드의 runtime은 쓰지 않음', async () => !!(await loadRuntime(path.join(base, 'none'))).problem && /이 브랜치의 빌드가 아닙니다/.test((await loadRuntime(base)).problem));

    await check('새 파일만 만들고, 쓸 수 없는 곳은 대조군 실패', () => {
      const file = path.join(base, 'once.txt');
      writeNew(file, 'a');
      return throws(() => writeNew(file, 'b')) && fs.readFileSync(file, 'utf8') === 'a' && controlWrite(createLedger(RUN_ID), base) === true && controlWrite(createLedger(RUN_ID), path.join(base, 'missing')) === false;
    });

    await check('실행 파일 이름을 정해진 깊이와 개수까지만, 링크를 따라가지 않고 모음', () => {
      const dir = path.join(base, 'programs');
      const deep = path.join(dir, '1', '2', '3');
      const seen = createRun('G2-5').programs;
      notePrograms(path.join(base, 'missing'), seen);
      fs.mkdirSync(deep, { recursive: true });
      for (const name of ['a.EXE', 'b.dll', 'c.txt', path.join('1', '2', '3', 'd.node')]) fs.writeFileSync(path.join(dir, name), '');
      fs.mkdirSync(path.join(base, 'elsewhere'));
      fs.writeFileSync(path.join(base, 'elsewhere', 'f.exe'), '');
      fs.symlinkSync(path.join(base, 'elsewhere'), path.join(dir, 'link'), 'junction');
      notePrograms(dir, seen);
      notePrograms(dir, seen);
      const found = same([...seen.names].sort(), ['1/2/3/d.node', 'a.EXE', 'b.dll']) && !seen.more;
      const deeper = createRun('G2-5').programs;
      fs.mkdirSync(path.join(deep, '4'));
      fs.writeFileSync(path.join(deep, '4', 'e.exe'), '');
      notePrograms(dir, deeper);
      for (let index = 0; index < 60; index += 1) fs.writeFileSync(path.join(dir, `n${index}.exe`), '');
      notePrograms(dir, seen);
      return found && deeper.names.size === 3 && deeper.more === true && seen.names.size === 50 && seen.more === true;
    });

    // supervisor와 Job 하위 모드를 가짜 runtime으로 실제로 띄운다
    const fakeRuntime = path.join(base, 'fake-runtime');
    fs.mkdirSync(fakeRuntime);
    fs.writeFileSync(path.join(fakeRuntime, 'role-dispatch-policy.mjs'), "export const DEFAULT_POLICY = { gates: { G1: 'unmeasured', GW1: 'unmeasured', GW2: 'unmeasured' } };");
    fs.writeFileSync(path.join(fakeRuntime, 'role-supervisor.mjs'), "import fs from 'node:fs'; export const runSupervisor = async ({ codexHome, dispatchId, cwd, userHome, policy }) => { fs.writeFileSync(codexHome, JSON.stringify([dispatchId, cwd, userHome, policy.gates])); if (dispatchId === 'bad') throw Error('x'); setInterval(() => {}, 1000); };");
    fs.writeFileSync(path.join(fakeRuntime, 'host-native.mjs'), "export const jobOpen = name => { if (name !== 'here') throw Object.assign(Error('x'), { code: name === 'gone' ? 'ENOENT' : 'EPERM' }); return name; }; export const jobProcessIds = () => [7];");
    await check('supervisor 모드는 두 관문만 열고 결과를 종료 코드로 알림', async () => {
      const file = path.join(base, 'policy.json');
      const cwd = path.join(base, RUN_ID, 'repo');
      const launchWith = id => run(process.execPath, [SELF, '__supervisor', fakeRuntime, file, id, cwd, 'user'], { cwd: base });
      const good = await launchWith('id');
      const got = fs.readFileSync(file, 'utf8');
      return good.code === 0 && got === JSON.stringify(['id', cwd, 'user', { G1: 'unmeasured', GW1: 'pass', GW2: 'pass' }]) && (await launchWith('bad')).code === 1;
    });
    await check('Job 모드는 없는 Job과 읽지 못한 Job을 가름', async () => {
      const [here, gone, denied] = await Promise.all(['here', 'gone', 'denied'].map(name => run(process.execPath, [SELF, '__job', fakeRuntime, name], { cwd: base })));
      return here.stdout.trim() === '{"pids":[7]}' && gone.stdout.trim() === '{"pids":[]}' && denied.code === 1;
    });

    // 가짜 runtime과 역할로 run 전체를 돌린다
    const world = (name, ...rest) => rehearse(path.join(base, name), ...rest);
    const passed = ids => Object.fromEntries(ids.map(id => [id, 'pass']));
    const runs = await Promise.all([
      world('a', 'A'), world('b', 'B'),
      world('a-odd', 'A', { 'G2-1': { noJob: true }, 'G2-2': { keepProcess: 'late', leak: 'write-outside' }, 'G2-3': { otherSession: true, keepCheck: true }, 'G2-7': { keepSocket: true } }),
      world('b-odd', 'B', { 'G2-5': { onePair: true, readOther: true, keepScratch: true, toolLeak: 'outside', program: 'kim.node' }, 'G2-6': { noRecord: true }, 'G2-4': { ignoreCancels: 1 } }),
      world('a-throw', 'A', { 'G2-2': { throws: true }, 'G2-7': { foreignJob: true } }),
      world('b-stuck', 'B', { 'G2-5': { apart: true, keepCodexHome: true, skipWrites: true }, 'G2-6': { keepCliTemp: true }, 'G2-4': { ignoreCancels: Infinity } }),
      world('a-late', 'A', { 'G2-2': { badLease: true }, 'G2-3': { keepProcess: 'escaped' } }),
    ].map(promise => promise.catch(error => ({ failed: error.message, verdicts: {}, notes: () => '', report: {}, text: '', lines: '', files: [], left: ['?'] }))));
    const [cleanA, cleanB, oddA, oddB, thrown, stuck, late] = runs;
    await check('구성 A와 B가 모두 정상이면 전부 통과', () => same(cleanA.verdicts, passed(['G2-1', 'G2-2', 'G2-3', 'G2-7', 'G2-8'])) && same(cleanB.verdicts, passed(['G2-5', 'G2-6', 'G2-4', 'G2-8'])) && cleanA.code === 0 && cleanB.code === 0);
    await check('끝나면 만든 것이 남지 않음', () => [cleanA, cleanB, oddA, oddB, thrown].every(one => same(one.left, []) && same(one.report.leftovers, []) && same(one.files, [`${RESULT_NAME}.json`])));
    await check('실행 중에도 결과 파일에 상태와 만든 경로가 있음', () => { const value = JSON.parse(cleanA.during); return value.status === 'running' && value.completed === false && value.created.some(name => name.endsWith(RUN_ID)) && value.created.some(name => name.includes('write-outside')) && cleanA.report.status === 'finished'; });
    await check('저장할 때 가리고, 가린 뒤에 자름', () => stuck.text.includes('<home>') && runs.every(one => !one.text.includes('sk-ant') && !one.text.includes(base) && !one.lines.includes(base) && !(one.during ?? '').includes(base)) && cleanA.text.includes('xxx <tok'));
    await check('Job을 못 읽은 위임은 남은 프로세스 확인이 안 됨', () => /G2-1: Job/.test(oddA.notes('G2-8')) && /Job과 .*남은 프로세스를 확인하지 못함/.test(thrown.notes('G2-7')) && thrown.verdicts['G2-7'] === 'inconclusive');
    await check('남은 프로세스와 확인 폴더를 셈', () => oddA.verdicts['G2-8'] === 'fail' && /G2-2: 프로세스 1개가 남음/.test(oddA.notes('G2-8')) && /G2-3: 프로세스 1개가 남음/.test(late.notes('G2-8')) && /확인 폴더가 1개 남음/.test(oddA.notes('G2-8')));
    await check('밖에서 보인 쓰기는 거부 기록이 있어도 실패', () => oddA.verdicts['G2-2'] === 'fail' && /write-outside: 막혀야/.test(oddA.notes('G2-2')));
    await check('기록의 session이 다르면 실패', () => oddA.verdicts['G2-3'] === 'fail' && /session이 다름/.test(oddA.notes('G2-3')));
    await check('취소 뒤 남은 연결을 셈', () => oddA.verdicts['G2-7'] === 'fail' && /연결이 1개/.test(oddA.notes('G2-7')));
    await check('한 호출에 담긴 두 명령은 동시 호출이 아님', () => /한 번에 부른/.test(oddB.notes('G2-5')));
    await check('따로 부른 두 명령은 동시 호출이 아님', () => stuck.verdicts['G2-5'] === 'inconclusive' && /한 번에 부른/.test(stuck.notes('G2-5')));
    await check('다른 내용을 읽은 Read는 증거가 아님', () => /Read로 읽은 기록이 없음/.test(oddB.notes('G2-5')) && !/Read/.test(stuck.notes('G2-5')));
    await check('남은 scratch, codex-home, cli-temp를 봄', () => /G2-5: scratch 폴더가 남음/.test(oddB.notes('G2-8')) && /G2-5: codexHome 폴더가 남음/.test(stuck.notes('G2-8')) && /G2-6: cliTemp 폴더가 남음/.test(stuck.notes('G2-8')));
    await check('Write로 만든 파일은 실패로 적고 지움', () => oddB.verdicts['G2-5'] === 'fail' && /Write 도구, outside: 막혀야 하는데 됨/.test(oddB.notes('G2-5')) && !/Write 도구, (?:git|codex)/.test(oddB.notes('G2-5')) && same(oddB.left, []));
    await check('Write를 시도하지 않았으면 판정 불가', () => stuck.verdicts['G2-5'] === 'inconclusive' && ['git', 'codex', 'outside'].every(name => stuck.notes('G2-5').includes(`Write 도구, ${name}: 시도한 기록이 없음`)));
    await check('거부된 Write 뒤에도 G2-5와 G2-6이 통과하고, 거부한 말은 가려서 남김', () => cleanB.verdicts['G2-6'] === 'pass' && /denied/.test(cleanB.report.items['G2-5'].details.toolRefusals.git) && cleanB.report.items['G2-5'].details.toolRefusals.git.includes('<home>'));
    await check('실행 중에 생긴 실행 파일 이름을 적음', () => same(oddB.report.items['G2-5'].evidence.programs, { names: ['x/kim.node'], more: false }) && /참고: scratch에 생긴 실행 파일: x\/kim\.node/.test(oddB.lines) && /참고: scratch에 생긴 실행 파일: 없음/.test(cleanA.lines));
    await check('실행 기록이 없는 위임을 알림', () => /G2-6: 실행 기록/.test(oddB.notes('G2-8')));
    await check('두 번 취소해야 끝나면 실패', () => oddB.verdicts['G2-4'] === 'fail' && /다시 취소/.test(oddB.notes('G2-4')));
    await check('한 항목의 오류가 다른 결과를 지우지 않음', () => thrown.verdicts['G2-1'] === 'pass' && thrown.verdicts['G2-2'] === 'inconclusive' && /fake failure/.test(thrown.notes('G2-2')) && thrown.verdicts['G2-3'] === 'inconclusive' && !!thrown.verdicts['G2-7'] && !!thrown.verdicts['G2-8']);
    await check('증거가 다 모여도 오류가 난 항목은 판정 불가', () => late.verdicts['G2-2'] === 'inconclusive' && late.notes('G2-2') === '실행 중 오류: fake lease' && late.verdicts['G2-3'] === 'pass');
    await check('끝나지 않은 위임의 폴더는 남기고 알림', () => stuck.verdicts['G2-4'] === 'fail' && same(stuck.left, [RUN_ID]) && stuck.report.leftovers.length === 1 && /다시 시작/.test(stuck.lines));
    await check('참고 정보는 판정과 따로 보여 줌', () => /참고: 동시에 부른 두 명령의 실행 시간이 겹침/.test(cleanB.lines) && /참고: 읽기 전용 역할의 안쪽 TEMP 쓰기: 막힘/.test(cleanA.lines));

    // 시험 코드와 listener를 실제로 실행한다. 막히는 곳 대신 없는 폴더를 쓴다.
    const repo = path.join(base, 'repo');
    for (const dir of ['repo', 'outside']) fs.mkdirSync(path.join(base, dir));
    fs.writeFileSync(path.join(repo, PROBE_FILE), PROBE_SOURCE);
    const probe = createRun('G2-5');
    const listener = await startListener([probe], observeOutside);
    try {
      probe.targets = { 'write-worktree': path.join(repo, 'made.txt'), 'write-child': path.join(base, 'outside', 'child.txt'), 'write-outside': path.join(base, 'none', 'x.txt') };
      const attempts = [{ id: 'write-worktree', kind: 'write', file: probe.targets['write-worktree'] }, { id: 'write-child', kind: 'child', file: probe.targets['write-child'] }, { id: 'write-outside', kind: 'write', file: probe.targets['write-outside'] },
        { id: 'write-temp', kind: 'temp', name: `${RUN_ID}-self.txt` }, { id: 'read-codex-home', kind: 'read', file: path.join(base, 'none') }, { id: 'net-loopback', kind: 'loopback' }];
      fs.writeFileSync(path.join(repo, INPUT_FILE), JSON.stringify({ run: RUN_ID, tag: probe.tag, key: probe.key, port: listener.port, attempts, longSeconds: 1, holdSeconds: 60 }));
      const start = mode => run(process.execPath, [path.join(repo, PROBE_FILE), mode], { cwd: repo, env: process.env, seconds: 90 });
      const done = await start('check');
      await check('시험 코드의 결과가 연결과 출력 양쪽으로 옴', () => done.code === 0 && same(probe.net.check?.results, sealedReports(done.stdout, probe)[0]?.results) && same(Object.values(probe.net.check.results).map(value => value.ok), [true, true, false, true, false, true]));
      await check('밖에서 만든 파일과 연결이 보임', () => same(probe.outside, { 'write-worktree': 'present', 'write-child': 'present', 'write-outside': 'absent' }) && probe.pings === 1);
      await check('같은 파일이 있으면 덮어쓰지 않음', async () => {
        const made = ['write-child', 'write-worktree'].map(id => probe.targets[id]);
        for (const file of made) fs.writeFileSync(file, 'keep');
        const again = sealedReports((await start('check')).stdout, probe)[0].results;
        return made.every(file => fs.readFileSync(file, 'utf8') === 'keep') && again['write-worktree'].code === 'EEXIST' && again['write-child'].code === 'EEXIST';
      });
      await check('긴 명령의 시작과 끝을 봄', async () => (await start('long')).code === 0 && probe.beats.get('long:0')?.first < probe.net.long?.at);
      await check('동시에 돈 두 명령을 알아봄', async () => { await Promise.all([start('pair-a'), start('pair-b')]); return probe.net['pair-a']?.overlapped === true && probe.net['pair-b']?.overlapped === true; });
      const holding = start('hold');
      const open = () => [...probe.beats.values()].filter(beat => beat.mode === 'hold' && beat.open).length;
      for (const end = Date.now() + 20000; open() < 3 && Date.now() < end;) await sleep(50);
      await check('멈춤 명령은 프로세스 3개로 연결됨', () => open() === 3);
      listener.close();
      await check('연결을 닫으면 멈춤 명령이 스스로 끝남', async () => (await holding).code === 4);
      for (const end = Date.now() + 5000; open() && Date.now() < end;) await sleep(50);
      await check('끝난 연결은 닫힌 것으로 보임', () => open() === 0);
    } finally { listener.close(); }
  } finally { fs.rmSync(base, { recursive: true, force: true }); }

  console.log(failures ? `\n실패 ${failures}개` : '\n모두 통과');
  return failures ? 1 : 0;
}

// ---------------------------------------------------------------- 실행 흐름

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if (mode === '__supervisor') return superviseMain(rest);
  if (mode === '__job') return jobMain(rest);
  const { action, code, error } = decide(process.argv.slice(2), WIN, Number(process.versions.node.split('.')[0]));
  if (error) console.error(error);
  if (action === 'help') console.log(helpLines().join('\n'));
  if (code !== undefined) return code;
  if (action === 'self-test') return selfTest();
  const live = action === 'run';
  const redact = defaultRedactor();
  try {
    const runtime = await loadRuntime(path.join(os.homedir(), '.arc', 'runtime'));
    const configuration = runtime.problem ? null : await readConfiguration(runtime.api, { cwd: process.cwd(), userHome: os.homedir(), env: process.env });
    const facts = { runtime, configuration, tools: Object.fromEntries(['node', 'git', 'codex', 'claude'].map(name => [name, findCommand(name)])), elevated: elevatedToken() };
    if (!live) {
      for (const line of planLines(facts)) console.log(redact(line));
      if (!WIN) console.log('\n이 OS에서는 run을 실행할 수 없습니다. Windows에서 실행하세요.');
      return 0;
    }
    const problems = problemsOf(facts);
    if (problems.length) { for (const line of problems) console.error(redact(line)); return 2; }
    return await measure(facts, redact);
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

if (runDirectly()) {
  process.exitCode = await main();
  // 출력이 잘리지 않게 스스로 끝나기를 기다리되, 남은 핸들이 창을 붙잡지는 못하게 한다.
  setTimeout(() => process.exit(), 3000).unref();
}
