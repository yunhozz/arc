import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const initInput = {
  mode: 'plan',
  actor: {id: 'operator', role: 'orchestrator'},
  selection: {messageRef: 'harness-selection', contentHash: 'sha256:' + 'a'.repeat(64)},
};

export function noteInput(requestId, expectedRevision, text) {
  return {
    requestId, expectedRevision, actor: initInput.actor,
    evidence: {kind: 'note', messageRef: requestId, data: {text}},
  };
}

const markerName = '.arc-harness-work';
const childFlag = '--arc-harness-child';
const fixedDate = '2026-01-01T00:00:00Z';
const commonOptions = {
  root: {type: 'string'}, work: {type: 'string'}, out: {type: 'string'},
};

function within(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

async function replaceWork(work, root, owner) {
  const home = os.homedir();
  const privateDirs = ['.arc', '.claude', '.codex', '.gemini', '.grok'].map(name => path.join(home, name));
  if ([home, process.cwd(), root].some(dir => within(work, dir)) || within(root, work)
    || privateDirs.some(dir => within(dir, work))) {
    throw Error(`Unsafe --work directory: ${work}`);
  }
  const stat = await lstatIfPresent(work);
  const marker = path.join(work, markerName);
  const contents = `${owner}\n${work}\n`;
  if (stat) {
    if (!stat.isDirectory()) throw Error(`--work must be a directory: ${work}`);
    if ((await fs.readdir(work)).length) {
      const stamp = await lstatIfPresent(marker);
      if (!stamp?.isFile() || stamp.size !== Buffer.byteLength(contents)
        || await fs.readFile(marker, 'utf8') !== contents) {
        throw Error(`Refusing to replace nonempty unowned --work directory: ${work}`);
      }
    }
    await fs.rm(work, {recursive: true});
  }
  await fs.mkdir(work, {mode: 0o700});
  await fs.writeFile(marker, contents, {flag: 'wx'});
  await fs.mkdir(path.join(work, 'home'), {mode: 0o700});
  await fs.mkdir(path.join(work, 'tmp'), {mode: 0o700});
}

async function lstatIfPresent(filename) {
  try {
    return await fs.lstat(filename);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function isolatedEnv(work) {
  const home = path.join(work, 'home');
  return {
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: home,
    TMPDIR: path.join(work, 'tmp'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_DATA_HOME: path.join(home, '.local', 'share'),
    TZ: 'UTC',
    LC_ALL: 'C',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_DATE: fixedDate,
    GIT_COMMITTER_DATE: fixedDate,
  };
}

export async function runHarness(entry, options, run, validate = () => {}) {
  const [first, ...rest] = process.argv.slice(2);
  const child = first === childFlag;
  const {values} = parseArgs({args: child ? rest : process.argv.slice(2), options: {...commonOptions, ...options}});
  for (const key of Object.keys(commonOptions)) {
    if (!values[key]) throw Error(`--${key} is required`);
  }
  validate(values);
  const root = await fs.realpath(values.root);
  const requested = path.resolve(values.work);
  const work = path.join(await fs.realpath(path.dirname(requested)), path.basename(requested));
  const out = path.resolve(values.out);
  if (child) {
    if (process.env.HOME !== path.join(work, 'home') || process.cwd() !== work) {
      throw Error('Harness child requires an isolated home and working directory');
    }
    return run({...values, root, work, out});
  }
  const script = fileURLToPath(entry);
  await replaceWork(work, root, path.basename(script));
  const args = [script, childFlag, '--root', root, '--work', work, '--out', out];
  for (const key of Object.keys(options)) {
    if (values[key] !== undefined) args.push(`--${key}`, values[key]);
  }
  const result = spawnSync(process.execPath, args, {cwd: work, env: isolatedEnv(work), stdio: 'inherit'});
  if (result.error) throw result.error;
  if (result.signal) throw Error(`Harness child terminated by ${result.signal}`);
  return result.status;
}

const source = '# Harness fixture\n';
export async function createRepo(work) {
  const cwd = path.join(work, 'repo');
  await fs.mkdir(cwd);
  await fs.writeFile(path.join(cwd, 'plan.md'), source);
  const config = [
    '-c', 'init.defaultBranch=main', '-c', 'user.name=arc-harness',
    '-c', 'user.email=arc-harness@example.invalid', '-c', 'commit.gpgsign=false',
  ];
  for (const args of [['init', '-q'], ['add', '--', 'plan.md'], ['commit', '-q', '-m', 'fixture']]) {
    execFileSync('git', [...config, ...args], {cwd});
  }
  return cwd;
}

export async function loadHandler(root, work) {
  const {createToolHandler, TOOLS} = await import(pathToFileURL(path.join(root, 'lib/mcp/tools.mjs')));
  const runtime = await import(pathToFileURL(path.join(root, 'lib/runtime/command.mjs')));
  const {version: packageVersion} = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const userHome = path.join(work, 'home');
  const homes = Object.fromEntries(['claude', 'codex', 'gemini', 'grok'].map(p => [p, path.join(userHome, '.' + p)]));
  const handler = createToolHandler({
    userHome,
    loadRuntime: () => runtime,
    readCore: () => ({state: 'ready', manifest: {schema: 1, packageVersion, runtimeHash: 'harness', policyHash: 'harness', files: {}}}),
    readConfig: () => ({enabled: true, homes, env: {}, packageVersion}),
  });
  return {handler, TOOLS};
}

function scenarios(cwd) {
  const workflow = 'capture';
  const params = {platform: 'claude', cwd, workflow};
  const route = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
  const dispatch = {...route, dispatchId: 'dispatch-1'};
  const slug = 'capture';
  const handoff = {platform: params.platform, cwd, slug};
  const cases = [];
  function add(tool, name, kind, inputParams) {
    cases.push({case: `${tool}/${name}`, kind, tool, params: inputParams});
  }
  function addTool(command, valid, invalid) {
    const tool = 'arc_' + command;
    for (const [name, inputParams] of valid) add(tool, name, 'valid', inputParams);
    add(tool, 'invalid', 'invalid', invalid);
  }
  function views(makeParams) {
    return ['summary', 'full'].map(view => [view, {...makeParams(view), view}]);
  }
  addTool('init', [['initialized', {...params, input: initInput}]], {...params, cwd: 'relative'});
  addTool('record', views(view => ({
    ...params, input: noteInput('record-' + view, view === 'summary' ? 0 : 1, 'Fixture note'),
  })), {...params, input: {...noteInput('invalid-record', 2, 'Fixture note'), unknown: true}});
  addTool('status', views(() => params), {...params, workflow: '../invalid'});
  addTool('prepare', views(view => ({
    ...params,
    input: {requestId: 'prepare-' + view, expectedRevision: view === 'summary' ? 2 : 3, actor: initInput.actor, operation: 'check', taskId: 'T1'},
  })), params);
  function statement(command, view, expectedRevision) {
    return {
      requestId: command + '-' + view, expectedRevision, actor: initInput.actor, intentId: 'check-1',
      result: {status: 'unknown', messageRef: command, data: {}},
    };
  }
  addTool('result', views(view => ({
    ...params, input: statement('result', view, view === 'summary' ? 4 : 5),
  })), params);
  addTool('reconcile', views(view => ({
    ...params, input: statement('reconcile', view, view === 'summary' ? 6 : 7),
  })), params);
  const routing = {
    routing_status: route,
    prepare_dispatch: {...route, role: 'arc_scouter', expectedRevision: 'unconfigured', requestId: 'dispatch', taskId: 'T1'},
    run_dispatch: {...dispatch, brief: 'Fixture brief'},
    observe: {...dispatch, waitMs: 0},
    resume: {...dispatch, brief: 'Fixture brief'},
    cancel: dispatch,
    cleanup_dispatches: {
      ...route, approvalRef: 'approved',
      dispatches: [{dispatchId: dispatch.dispatchId, state: 'reserved', updatedAt: fixedDate}],
    },
    start_host_service: dispatch,
  };
  for (const [command, input] of Object.entries(routing)) {
    addTool(command, [['unconfigured', {...params, input}]], {...params, input: {...input, unknown: true}});
  }
  addTool('handoff_record_write', [['write', {...handoff, input: {content: source}}]], handoff);
  addTool('handoff_record_save_revision', [['save', {...handoff, input: {
    sourcePath: path.join(cwd, 'plan.md'),
    contentHash: 'sha256:' + createHash('sha256').update(source).digest('hex'),
    name: 'capture.md',
  }}]], handoff);
  return cases;
}

function normalize(text, work) {
  const uuids = new Map();
  const replaceWork = value => value.replaceAll(JSON.stringify(work).slice(1, -1), () => '<work>');
  return replaceWork(text)
    .replace(/([,{]\s*"runtimeHash"\s*:\s*)"sha256:[0-9a-f]{64}"/g, '$1"<runtimeHash>"')
    .replace(/\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\b/g, '<iso>')
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, uuid => {
      const key = uuid.toLowerCase();
      if (!uuids.has(key)) uuids.set(key, `<uuid#${uuids.size + 1}>`);
      return uuids.get(key);
    })
    .replace(/("(?:[^"\\]|\\.)*(?:At|Time)"\s*:\s*)(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(?=\s*[,}])/g,
      (match, key, number) => Number(number) > 1e12 ? key + '"<epoch>"' : match);
}

async function capture({root, work, out}) {
  const cwd = await createRepo(work);
  const {handler, TOOLS} = await loadHandler(root, work);
  const cases = scenarios(cwd);
  for (const {name, view} of TOOLS) {
    const valid = cases.filter(entry => entry.tool === name && entry.kind === 'valid');
    if (!valid.length || (view && !['summary', 'full'].every(v => valid.some(entry => entry.params.view === v)))
      || !cases.some(entry => entry.tool === name && entry.kind === 'invalid')) {
      throw Error(`Missing capture coverage for ${name}`);
    }
  }
  const entries = [];
  for (const entry of cases) {
    const {content, isError, meta} = await handler(entry.tool, entry.params);
    if (isError) throw Error(`${entry.case}: ${content[0].text}`);
    entries.push({
      ...entry,
      params: JSON.parse(JSON.stringify(entry.params).replaceAll(JSON.stringify(work).slice(1, -1), () => '<work>')),
      text: normalize(content[0].text, work), isError, meta,
    });
  }
  await fs.writeFile(out, JSON.stringify(entries, null, 2) + '\n');
  return 0;
}

async function readCases(filename) {
  const cases = JSON.parse(await fs.readFile(filename, 'utf8'));
  const indexed = new Map();
  for (const entry of cases) {
    if (indexed.has(entry.case)) throw Error(`Duplicate case in ${filename}: ${entry.case}`);
    indexed.set(entry.case, entry);
  }
  return indexed;
}

function comparedFields({kind, tool, text, isError, meta}) {
  if (kind === 'valid') return {kind, tool, text, isError, meta};
  const {decision, ruleIds, reasonCode} = JSON.parse(text).result;
  return {kind, tool, decision, ruleIds, reasonCode, exitCode: meta.exitCode, isError};
}

async function compare([left, right]) {
  const [a, b] = await Promise.all([readCases(left), readCases(right)]);
  const differences = [...new Set([...a.keys(), ...b.keys()])].filter(name =>
    !a.has(name) || !b.has(name)
    || JSON.stringify(comparedFields(a.get(name))) !== JSON.stringify(comparedFields(b.get(name))));
  if (differences.length) console.error(differences.join('\n'));
  return differences.length ? 1 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (process.argv[2] === '--compare') {
      if (process.argv.length !== 5) throw Error('Expected --compare <a> <b>');
      process.exitCode = await compare(process.argv.slice(3));
    } else {
      process.exitCode = await runHarness(import.meta.url, {}, capture);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
