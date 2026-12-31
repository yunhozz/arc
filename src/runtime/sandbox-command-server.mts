// Stdio MCP server with one tool that runs a command inside `codex sandbox` (spec 4.6). No path runs a command without it.
import fs from 'node:fs';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import type {ChildProcess} from 'node:child_process';
import type {Readable, Writable} from 'node:stream';
import {checkWindowsCommandLine} from './local-cli.mjs';
import {within} from './scope.mjs';
import {sandboxEnvironment} from './windows-sandbox.mjs';

export const COMMAND_SERVER_NAME = 'bridge_shell';
export const COMMAND_TOOL_NAME = 'mcp__bridge_shell__run';
const TOOL = 'run';
const LINE_LIMIT = 1024 * 1024;
const RUNNING_LIMIT = 4;
const DEFAULT_TIMEOUT_MS = 600000;
const STOP_MS = 5000;
const PIPE_MS = 2000;
const SYSTEM_OUTPUT_LIMIT = 4096;
const KIB = 1024;
const STATUS_LIMIT = 64;

export type CommandPolicy = {version:1;dispatchId:string;codex:{file:string;prefixArgs:string[]};
  sandboxArgs:string[];worktree:string;scratch:string;env:Record<string,string>};
type CommandInput = {argv?:string[];command?:string;shell?:'powershell'|'cmd'};
type ServerOptions = {policy:CommandPolicy;input:Readable;output:Writable;env?:NodeJS.ProcessEnv;system32?:string;
  spawn?:typeof spawn;killTree?:(pid:number) => Promise<boolean>;exit?:(code:number) => void};

const isRecord = (value:unknown):value is Record<string,unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value:unknown):value is string => typeof value === 'string' && !value.includes('\0');
const isAbsolute = (value:unknown):value is string => isText(value) && path.isAbsolute(value);
const isList = <T,>(value:unknown, item:(entry:unknown) => entry is T):value is T[] => Array.isArray(value) && value.every(item);
const hasKeys = (value:Record<string,unknown>, names:string[]) =>
  Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
const codeOf = (error:unknown) => String((error as NodeJS.ErrnoException|null)?.code ?? 'UNKNOWN');

// ---------------------------------------------------------------- policy

export function readCommandPolicy(file:string):CommandPolicy {
  const value:unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  const valid = isRecord(value) && hasKeys(value, ['version', 'dispatchId', 'codex', 'sandboxArgs', 'worktree', 'scratch', 'env'])
    && value.version === 1
    && isText(value.dispatchId) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value.dispatchId)
    && isRecord(value.codex) && hasKeys(value.codex, ['file', 'prefixArgs'])
    && isAbsolute(value.codex.file) && isList(value.codex.prefixArgs, isAbsolute)
    // Only `-c value` pairs, so no entry can end the sandbox options early.
    && isList(value.sandboxArgs, isText) && value.sandboxArgs.length > 0 && value.sandboxArgs.length % 2 === 0
    && value.sandboxArgs.every((arg, index) => index % 2 === 1 || arg === '-c')
    && isAbsolute(value.worktree) && isAbsolute(value.scratch)
    && isRecord(value.env) && Object.values(value.env).every(isText);
  if (!valid) throw Error('Invalid command policy');
  return value as CommandPolicy;
}

// ---------------------------------------------------------------- input

const INPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    argv: {type: 'array', minItems: 1, maxItems: 256, items: {type: 'string'}},
    command: {type: 'string', minLength: 1, maxLength: 16000},
    shell: {type: 'string', enum: ['powershell', 'cmd']},
    cwd: {type: 'string'},
    timeoutMs: {type: 'integer', minimum: 1000, maximum: 1500000},
  },
};
/** The message is one line for the caller. */
class InputError extends Error {}

function readInput(value:unknown):CommandInput&{cwd:string;timeoutMs:number} {
  const {argv: argvRule, command: commandRule, timeoutMs: timeRule} = INPUT_SCHEMA.properties;
  if (!isRecord(value)) throw new InputError('The arguments must be an object.');
  if (Object.keys(value).some(name => !Object.hasOwn(INPUT_SCHEMA.properties, name))) {
    throw new InputError('Unknown argument. Allowed: argv, command, shell, cwd, timeoutMs.');
  }
  const {argv, command, shell, cwd = '.', timeoutMs = DEFAULT_TIMEOUT_MS} = value;
  if ((argv === undefined) === (command === undefined)) throw new InputError('Pass exactly one of argv and command.');
  if (argv !== undefined && (!isList(argv, isText) || argv.length < argvRule.minItems || argv.length > argvRule.maxItems)) {
    throw new InputError('argv must be 1 to 256 strings without NUL characters.');
  }
  // JSON Schema counts characters, not UTF-16 units.
  if (command !== undefined && (!isText(command) || command === '' || [...command].length > commandRule.maxLength)) {
    throw new InputError('command must be a string of 1 to 16000 characters without NUL characters.');
  }
  if (shell !== undefined && (command === undefined || (shell !== 'powershell' && shell !== 'cmd'))) {
    throw new InputError('shell must be powershell or cmd and needs command.');
  }
  // cmd /c runs the first line only and reports success.
  if (shell === 'cmd' && /[\r\n]/.test(command as string)) {
    throw new InputError('A cmd command must be one line. Join the commands with &&, or save them as a script file in the worktree or the scratch folder and run that file.');
  }
  if (!isText(cwd)) throw new InputError('cwd must be a string without NUL characters.');
  if (!Number.isInteger(timeoutMs) || (timeoutMs as number) < timeRule.minimum || (timeoutMs as number) > timeRule.maximum) {
    throw new InputError('timeoutMs must be an integer from 1000 to 1500000.');
  }
  return {argv, command, shell, cwd, timeoutMs: timeoutMs as number} as CommandInput&{cwd:string;timeoutMs:number};
}

/** The real path of a folder in one of the roots. */
function resolveFolder(name:string, worktree:string, roots:readonly string[]):string {
  const refused = new InputError('cwd must be an existing folder inside the worktree or the scratch folder.');
  const target = path.resolve(worktree, name);
  // Another volume or a network share is refused before anything opens it: this process is outside the sandbox.
  if (roots.every(root => path.isAbsolute(path.relative(root, target)))) throw refused;
  try {
    const real = fs.realpathSync.native(target);
    if (roots.some(root => within(root, real)) && fs.statSync(real).isDirectory()) return real;
  } catch { /* refused below */ }
  throw refused;
}

function systemFolder(env:NodeJS.ProcessEnv):string {
  const root = Object.entries(env).find(([name, value]) => name.toUpperCase() === 'SYSTEMROOT' && value)?.[1];
  return root && /^[a-z]:[\\/]/i.test(root) ? path.win32.join(root, 'System32') : '';
}

export function innerCommand(input:CommandInput, system32:string):{argv:string[];verbatim:boolean} {
  if (input.argv) return {argv: input.argv, verbatim: false};
  if (!system32) throw new InputError('The Windows system folder is unknown, so shell commands cannot run. Use argv.');
  if (input.shell === 'cmd') {
    return {argv: [path.win32.join(system32, 'cmd.exe'), '/d', '/s', '/c', `"${input.command}"`], verbatim: true};
  }
  return {argv: [path.win32.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), '-NoProfile', '-NonInteractive', '-Command',
    `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${input.command}`], verbatim: false};
}

// ---------------------------------------------------------------- start code

/**
 * Runs inside the sandbox and starts the command. Line 1 of stderr is the mark. Line 2 is the mark with `started` or
 * an error code. It is written before the command can answer, so a command cannot turn its own start into a failure.
 * One line without double quotes, so that no command line quoting changes it.
 */
const START_CODE = [
  `const {spawn} = require('node:child_process'), {writeSync} = require('node:fs');`,
  `const {argv, cwd, verbatim, mark} = JSON.parse(Buffer.from(process.argv[1], 'base64url').toString('utf8'));`,
  `const failed = error => { writeSync(2, mark + ' ' + (error.code || 'UNKNOWN') + '\\n'); process.exitCode = 127; };`,
  `writeSync(2, mark + '\\n');`,
  `try {`,
  `const child = spawn(argv[0], argv.slice(1), {cwd, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true, windowsVerbatimArguments: verbatim});`,
  `if (child.pid !== undefined) writeSync(2, mark + ' started\\n');`,
  `child.on('error', failed);`,
  `child.on('exit', code => { process.exitCode = code ?? 1; });`,
  `} catch (error) { failed(error); }`,
].join(' ');

/** Takes the mark lines off the front of stderr. Everything else goes to `rest` unchanged. */
function startGate(mark:string, rest:(bytes:Buffer) => void) {
  const line = Buffer.from(mark + '\n'), prefix = Buffer.from(mark + ' ');
  let pending = Buffer.alloc(0), open = true;
  const gate = {
    started: false,
    failure: null as string|null,
    add(chunk:Buffer) {
      if (!open) return rest(chunk);
      pending = Buffer.concat([pending, chunk]);
      if (!gate.started) {
        if (pending.length < line.length) return;
        if (!pending.subarray(0, line.length).equals(line)) return gate.end();
        gate.started = true;
        pending = pending.subarray(line.length);
      }
      const seen = Math.min(pending.length, prefix.length);
      if (!pending.subarray(0, seen).equals(prefix.subarray(0, seen))) return gate.end();
      const end = pending.indexOf('\n');
      if (end < 0) { if (pending.length > prefix.length + STATUS_LIMIT) gate.end(); return; }
      const status = pending.toString('latin1', prefix.length, end);
      if (/^[A-Z][A-Z0-9_]*$/.test(status)) gate.failure = status;
      if (gate.failure || status === 'started') pending = pending.subarray(end + 1);
      gate.end();
    },
    end() {
      if (!open) return;
      open = false;
      if (pending.length) rest(pending);
    },
  };
  return gate;
}

// ---------------------------------------------------------------- output

type Part = {bytes:Buffer;cutStart:boolean;cutEnd:boolean};

/** Keeps the first and the last bytes in fixed memory. */
function createCapture(headLimit:number, tailLimit:number) {
  const head = Buffer.alloc(headLimit), tail = Buffer.alloc(tailLimit);
  let headSize = 0, tailSize = 0;
  return {
    add(chunk:Buffer) {
      const copied = chunk.copy(head, headSize);
      headSize += copied;
      tailSize += chunk.length - copied;
      const kept = chunk.subarray(Math.max(copied, chunk.length - tailLimit));
      const start = (tailSize - kept.length) % tailLimit;
      kept.copy(tail, 0, kept.copy(tail, start));
    },
    read(ended:boolean):{parts:Part[];dropped:number} {
      const dropped = Math.max(0, tailSize - tailLimit), first = head.subarray(0, headSize);
      if (!dropped) return {parts: [{bytes: Buffer.concat([first, tail.subarray(0, tailSize)]), cutStart: false, cutEnd: !ended}], dropped};
      const split = tailSize % tailLimit;
      return {parts: [{bytes: first, cutStart: false, cutEnd: true},
        {bytes: Buffer.concat([tail.subarray(split), tail.subarray(0, split)]), cutStart: true, cutEnd: !ended}], dropped};
    },
  };
}

const TWO_BYTE_PAGES:Readonly<Record<number,string>> = {932: 'shift_jis', 936: 'gbk', 949: 'euc-kr', 950: 'big5'};
function pageLabel(page:number|null):string|null {
  if (page === null) return null;
  if (page === 866) return 'ibm866';
  return TWO_BYTE_PAGES[page] ?? (page === 874 || (page >= 1250 && page <= 1258) ? `windows-${page}` : null);
}

/** Bytes of an incomplete UTF-8 letter at the start and the end of a cut part. */
function utf8Cut({bytes, cutStart, cutEnd}:Part) {
  let start = 0, end = 0;
  if (cutStart) while (start < 3 && start < bytes.length && (bytes[start] & 0xc0) === 0x80) start++;
  if (cutEnd) for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const byte = bytes[bytes.length - back];
    if ((byte & 0xc0) === 0x80) continue;
    if (back < (byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1)) end = back;
    break;
  }
  return {start, end};
}

/** Decodes the parts of one stream with one encoding. `trimmed` counts the bytes of letters that a cut broke. */
async function decodeParts(parts:Part[], codePage:() => Promise<number|null>):Promise<{texts:string[];encoding:string;trimmed:number}> {
  try {
    const cuts = parts.map(utf8Cut);
    const texts = parts.map(({bytes}, index) => new TextDecoder('utf-8', {fatal: true}).decode(bytes.subarray(cuts[index].start, bytes.length - cuts[index].end)));
    return {texts, encoding: 'utf-8', trimmed: cuts.reduce((sum, {start, end}) => sum + start + end, 0)};
  } catch { /* not UTF-8 */ }
  const page = await codePage(), label = pageLabel(page);
  if (label === null) return {texts: parts.map(({bytes}) => bytes.toString('latin1')), encoding: 'unknown', trimmed: 0};
  // Node 22 reads windows-1252 as latin1 unless the text is decoded as a stream. `rest` is the mark of an incomplete letter.
  const decode = (bytes:Buffer) => { const decoder = new TextDecoder(label); return {text: decoder.decode(bytes, {stream: true}), rest: decoder.decode()}; };
  const broken = (bytes:Buffer) => decode(bytes).text.split('\ufffd').length;
  let trimmed = 0;
  const texts = parts.map(({bytes, cutStart, cutEnd}) => {
    // A tail that starts with the second half of a letter reads better from its next byte.
    if (cutStart && TWO_BYTE_PAGES[page!] && broken(bytes.subarray(1)) < broken(bytes)) { trimmed++; bytes = bytes.subarray(1); }
    const {text, rest} = decode(bytes);
    if (cutEnd && rest) trimmed++;
    return cutEnd ? text : text + rest;
  });
  return {texts, encoding: `cp${page}`, trimmed};
}

export async function decodeOutput(bytes:Buffer, codePage:() => Promise<number|null>):Promise<{text:string;encoding:string}> {
  const {texts, encoding} = await decodeParts([{bytes, cutStart: false, cutEnd: false}], codePage);
  return {text: texts[0], encoding};
}

async function readCapture(capture:ReturnType<typeof createCapture>, ended:boolean, codePage:() => Promise<number|null>) {
  const {parts, dropped} = capture.read(ended), {texts, encoding, trimmed} = await decodeParts(parts, codePage);
  return {text: texts.join(`\n[... ${dropped + trimmed} bytes dropped ...]\n`), encoding, truncated: dropped > 0};
}

// ---------------------------------------------------------------- server

type ToolResult = {content:{type:'text';text:string}[];isError:boolean};
const toolResult = (text:string, isError:boolean):ToolResult => ({content: [{type: 'text', text}], isError});
const describeTool = (scratch:string) => `Runs one command inside the Windows sandbox and returns its exit code, stdout and stderr. \
Pass exactly one of argv (no shell) or command with shell (powershell by default, or cmd). \
cwd is the worktree by default and must be inside the worktree or ${scratch}. \
Only the first 8 KiB and last 40 KiB of stdout and the first 4 KiB and last 12 KiB of stderr are returned. \
When the full output matters, send it to a file under ${scratch} and read that file with the next command. \
TEMP is deleted when the command ends, so do not keep files there.`;

/** The value of `work`, or null when it takes longer. */
async function inTime<T>(work:Promise<T>, ms:number):Promise<T|null> {
  let timer:ReturnType<typeof setTimeout>|undefined;
  try { return await Promise.race([work, new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); })]); }
  finally { clearTimeout(timer); }
}

type JobId = string|number;
type Job = {id:JobId;args:string[];mark:string;timeoutMs:number;abandoned:boolean;stop:() => void};
type End = {type:'exit';code:number|null}|{type:'error';code:string}|{type:'timeout'}|{type:'stop'};

export function startCommandServer(options:ServerOptions):void {
  const {policy, input, output, env = process.env, exit = code => { process.exit(code); }} = options;
  const start = options.spawn ?? spawn, system32 = options.system32 ?? systemFolder(env);
  const roots = [policy.worktree, policy.scratch].map(root => fs.realpathSync.native(root));
  const commandEnv = sandboxEnvironment(env, policy.env);

  /**
   * A fixed Windows program, outside the sandbox. It never starts in the worktree: cmd.exe looks for `chcp` in its
   * current folder first, and commands can write there.
   */
  const runSystem = (name:string, args:string[]) => new Promise<{code:number|null;text:string}>((resolve, reject) => {
    if (!system32) throw Error('Windows system folder unknown');
    const child = start(path.win32.join(system32, name), args,
      {cwd: system32, env: commandEnv, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: STOP_MS});
    let text = '';
    child.stdout!.on('data', (chunk:Buffer) => { if (text.length < SYSTEM_OUTPUT_LIMIT) text += chunk.toString('latin1'); });
    child.on('error', reject);
    child.on('close', code => resolve({code, text}));
  });
  const killTree = options.killTree ?? (async pid => (await runSystem('taskkill.exe', ['/PID', String(pid), '/T', '/F'])).code === 0);
  let page:Promise<number|null>|undefined;
  const codePage = () => page ??= inTime(runSystem('cmd.exe', ['/d', '/c', 'chcp'])
    .then(({text}) => { const digits = /(\d+)\D*$/.exec(text); return digits && Number(digits[1]); }).catch(() => null), STOP_MS);

  const queue:Job[] = [], active = new Map<JobId,Job>(), tasks = new Set<Promise<void>>();
  let stopping = false;
  const write = (message:object) => { if (!stopping) output.write(JSON.stringify({jsonrpc: '2.0', ...message}) + '\n'); };
  const reply = (id:JobId, result:object) => write({id, result});
  const fail = (id:JobId|null, code:number, message:string) => write({id, error: {code, message}});

  function prepare(id:JobId, value:unknown):Job {
    const {cwd, timeoutMs, ...command} = readInput(value);
    const {argv, verbatim} = innerCommand(command, system32);
    const mark = randomBytes(16).toString('hex');
    const payload = Buffer.from(JSON.stringify({argv, cwd: resolveFolder(cwd, policy.worktree, roots), verbatim, mark})).toString('base64url');
    const args = [...policy.codex.prefixArgs, 'sandbox', ...policy.sandboxArgs, '--', process.execPath, '-e', START_CODE, payload];
    if (checkWindowsCommandLine(policy.codex.file, args, 'win32')) {
      throw new InputError(`The command is too long for a Windows command line. Save it as a script file in the worktree or ${policy.scratch} and run that file.`);
    }
    return {id, args, mark, timeoutMs, abandoned: false, stop: () => {}};
  }

  /** True only when the whole tree is known to have ended. */
  async function endTree(child:ChildProcess, closed:Promise<true>):Promise<boolean> {
    // An open pipe means that a process of the tree is left.
    const ended = await inTime(Promise.resolve().then(() => killTree(child.pid!)).then(done => done && closed, () => false), STOP_MS) === true;
    if (!ended) child.kill('SIGKILL');
    return ended;
  }

  /** Runs one command. Null means that nobody waits for the answer. */
  async function perform(job:Job):Promise<ToolResult|null> {
    const startedAt = performance.now();
    // Codex takes its current folder as the writable work folder, so the requested cwd goes only to the start code.
    const child = start(policy.codex.file, job.args, {cwd: policy.worktree, env: commandEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true});
    const stdout = createCapture(8 * KIB, 40 * KIB), stderr = createCapture(4 * KIB, 12 * KIB), gate = startGate(job.mark, stderr.add);
    child.stdout!.on('data', stdout.add);
    child.stderr!.on('data', gate.add);
    child.stdout!.on('error', () => {});
    child.stderr!.on('error', () => {});
    let ended = false, timer:ReturnType<typeof setTimeout>|undefined;
    const closed = new Promise<true>(resolve => { child.on('close', () => { ended = true; resolve(true); }); });
    const stopped = new Promise<End>(resolve => { job.stop = () => resolve({type: 'stop'}); });
    // The first of these decides the answer; later ones change nothing.
    const end = await Promise.race([stopped, new Promise<End>(resolve => {
      child.on('exit', code => resolve({type: 'exit', code}));
      child.on('error', error => { if (child.pid === undefined) resolve({type: 'error', code: codeOf(error)}); });
      timer = setTimeout(() => resolve({type: 'timeout'}), job.timeoutMs);
    })]);
    clearTimeout(timer);
    if (end.type === 'error') return toolResult(`Codex could not be started: ${end.code}.`, true);
    let cleaned = true;
    if (end.type === 'exit') await inTime(Promise.race([closed, stopped]), PIPE_MS);
    else cleaned = await endTree(child, closed);
    child.stdout!.destroy(); child.stderr!.destroy();
    // Output of a command that was ended can stop inside a letter.
    const complete = end.type === 'exit' && ended;
    gate.end();
    if (job.abandoned) return null;

    const durationMs = Math.round(performance.now() - startedAt), errors = await readCapture(stderr, complete, codePage);
    const cleanup = cleaned ? {} : {cleanup: 'unconfirmed'};
    if (!gate.started) {
      const how = end.type === 'exit' ? `exit code ${end.code}` : `no start within ${job.timeoutMs} ms${cleaned ? '' : ', cleanup unconfirmed'}`;
      return toolResult(`The command was not confirmed as started inside the sandbox (${how}).${errors.text && `\n--- stderr ---\n${errors.text}`}`, true);
    }
    if (gate.failure) return toolResult(`The command could not be started: ${gate.failure}.`, true);
    const out = await readCapture(stdout, complete, codePage), timedOut = end.type === 'timeout';
    const info = {exitCode: end.type === 'exit' ? end.code : null, timedOut, durationMs,
      truncated: {stdout: out.truncated, stderr: errors.truncated}, encoding: {stdout: out.encoding, stderr: errors.encoding},
      backgroundProcesses: end.type === 'exit' && !complete, ...cleanup};
    const gap = out.text === '' || out.text.endsWith('\n') ? '' : '\n';
    return toolResult(`${JSON.stringify(info)}\n--- stdout ---\n${out.text}${gap}--- stderr ---\n${errors.text}`, timedOut);
  }

  function pump() {
    while (!stopping && tasks.size < RUNNING_LIMIT && queue.length) {
      const job = queue.shift()!;
      const task = perform(job).catch(error => toolResult(`The command could not be run: ${codeOf(error)}.`, true)).then(result => {
        tasks.delete(task);
        active.delete(job.id);
        if (result && !job.abandoned) reply(job.id, result);
        pump();
      });
      tasks.add(task);
    }
  }
  function abandon(job:Job) {
    job.abandoned = true;
    const waiting = queue.indexOf(job);
    if (waiting >= 0) { queue.splice(waiting, 1); active.delete(job.id); }
    job.stop();
  }
  function shutdown(code:number) {
    if (stopping) return;
    stopping = true;
    input.off('data', read);
    input.pause();
    for (const job of [...active.values()]) abandon(job);
    void Promise.all(tasks).then(() => exit(code));
  }

  function callTool(id:JobId, params:unknown) {
    if (!isRecord(params) || params.name !== TOOL) return fail(id, -32602, `Unknown tool. Available: ${TOOL}.`);
    let job:Job;
    try { job = prepare(id, params.arguments); }
    catch (error) {
      return reply(id, toolResult(error instanceof InputError ? error.message : `The command could not be prepared: ${codeOf(error)}.`, true));
    }
    active.set(id, job);
    queue.push(job);
    pump();
  }
  function handle(line:Buffer) {
    let message:unknown;
    try { message = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(line)); }
    catch { return fail(null, -32700, 'Parse error'); }
    if (!isRecord(message) || message.jsonrpc !== '2.0') return fail(null, -32600, 'Invalid request');
    const {id, method, params} = message;
    if (method === undefined && (Object.hasOwn(message, 'result') || Object.hasOwn(message, 'error'))) return;
    if (typeof method !== 'string') return fail(null, -32600, 'Invalid request');
    if (!Object.hasOwn(message, 'id')) {
      const job = method === 'notifications/cancelled' && isRecord(params) ? active.get(params.requestId as JobId) : undefined;
      if (job) abandon(job);
      return;
    }
    // Two answers with one id could not be told apart.
    if ((typeof id !== 'string' && typeof id !== 'number') || active.has(id)) return fail(null, -32600, 'Invalid request');
    switch (method) {
      case 'initialize':
        if (!isRecord(params) || typeof params.protocolVersion !== 'string') return fail(id, -32602, 'protocolVersion required');
        return reply(id, {protocolVersion: params.protocolVersion, capabilities: {tools: {}}, serverInfo: {name: COMMAND_SERVER_NAME, version: '1'}});
      case 'ping': return reply(id, {});
      case 'tools/list': return reply(id, {tools: [{name: TOOL, description: describeTool(policy.scratch), inputSchema: INPUT_SCHEMA}]});
      case 'tools/call': return callTool(id, params);
      default: return fail(id, -32601, 'Method not found');
    }
  }

  const line = Buffer.alloc(LINE_LIMIT);
  let size = 0;
  function read(chunk:Buffer) {
    for (let rest = chunk; rest.length && !stopping;) {
      const end = rest.indexOf('\n'), piece = end < 0 ? rest : rest.subarray(0, end);
      if (size + piece.length > LINE_LIMIT) return shutdown(1);
      piece.copy(line, size);
      size += piece.length;
      if (end < 0) return;
      rest = rest.subarray(end + 1);
      const length = size;
      size = 0;
      handle(line.subarray(0, length));
    }
  }
  input.on('data', read);
  for (const event of ['end', 'close', 'error']) input.on(event, () => shutdown(0));
  for (const event of ['close', 'error']) output.on(event, () => shutdown(1));
}

const isMain = () => { try { return Boolean(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch { return false; } };
if (isMain()) {
  try {
    startCommandServer({policy: readCommandPolicy(process.argv[2]), input: process.stdin, output: process.stdout});
    // A closed input ends every command and then the server.
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.stdin.destroy());
  } catch (error) {
    console.error(`${COMMAND_SERVER_NAME}: the command policy cannot be used (${error instanceof Error ? error.message : 'unknown error'})`);
    process.exitCode = 1;
  }
}
