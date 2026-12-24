import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdirPrivate} from '../../lib/runtime/host-native.mjs';
import {parseUiEvidenceBlock, uiEvidenceProblems} from '../../lib/runtime/ui-evidence.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const implementation = () => import('../../lib/runtime/ui-skills.mjs').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || !error.url?.endsWith('/ui-skills.mjs')) throw error;
  assert.fail('The UI skills runtime module is missing');
});
const implementer = 'arc_implementer';
const tester = 'arc_tester';
const ux = 'ui-ux-pro-max';
const browser = 'agent-browser';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const combinations = [['none'], ['web'], ['app'], ['terminal'], ['web', 'app'],
  ['web', 'terminal'], ['app', 'terminal'], ['web', 'app', 'terminal']];

function fixture(t, revision = 'a'.repeat(40)) {
  const home = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "arc o'home-"));
  t.after(() => removeTree(home));
  const hostHome = path.join(home, '.codex');
  const references = path.join(hostHome, 'skills/arc/references');
  for (const [id, entries] of [
    [ux, {'guide.md': '# Guide', 'references/quick-reference.md': '# Quick',
      'references/pro-rules.md': '# Rules',
      'scripts/search.py': 'import sys\nassert sys.argv[1:] == ["<query>", "--design-system"]\n'}],
    [browser, {'core/guide.md': '# Core', 'dogfood/guide.md': '# Dogfood'}],
  ]) {
    const files = {};
    for (const [name, content] of Object.entries(entries)) {
      const filename = path.join(references, id, name);
      fs.mkdirSync(path.dirname(filename), {recursive: true});
      fs.writeFileSync(filename, content);
      files[name] = {source: name, sha256: digest(content)};
    }
    const source = id === ux
      ? {type: 'git', repository: 'https://github.com/nextlevelbuilder/ui-ux-pro-max-skill', revision}
      : {type: 'npm', package: browser, version: '1.0.0', integrity: 'sha512-' + Buffer.alloc(64).toString('base64')};
    fs.writeFileSync(path.join(references, id, 'provenance.json'), JSON.stringify({
      schemaVersion: 1, skill: id, source, fetchedAt: '2026-12-19T00:00:00.000Z', files,
    }));
  }
  const executable = path.join(home, "browser's binary");
  const bytes = '#!/bin/sh\nexit 0\n';
  fs.writeFileSync(executable, bytes, {mode: 0o700});
  fs.mkdirSync(path.join(home, '.arc'));
  const program = {executable, version: '2.0.0'};
  fs.writeFileSync(path.join(home, '.arc/agent-browser.json'), JSON.stringify({
    schema: 1, ...program, sha256: 'sha256:' + digest(bytes), recordedAt: '2026-12-19T00:00:00.000Z',
  }));
  return {home, hostHome, references, executable, program};
}

test('documents follow the role and surface table', async () => {
  const {uiDocuments} = await implementation();
  assert.deepEqual(uiDocuments(implementer, ['web']), [ux + '/guide.md']);
  assert.deepEqual(uiDocuments(implementer, ['terminal']), [ux + '/references/quick-reference.md']);
  assert.deepEqual(uiDocuments(tester, ['web', 'app']), [ux + '/references/quick-reference.md',
    ux + '/references/pro-rules.md', browser + '/core/guide.md', browser + '/dogfood/guide.md']);
  assert.deepEqual(uiDocuments(tester, ['none']), []);
});

test('listed files must match and extra files are ignored', async t => {
  const f = fixture(t);
  const {loadUiSkills} = await implementation();
  const args = {hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['web']};
  const original = await loadUiSkills(args);
  fs.mkdirSync(path.join(f.references, ux, '__pycache__'));
  fs.writeFileSync(path.join(f.references, ux, '__pycache__/extra.pyc'), 'extra');
  assert.deepEqual(await loadUiSkills(args), original);
  const guide = path.join(f.references, ux, 'guide.md');
  fs.writeFileSync(guide, 'different');
  await assert.rejects(loadUiSkills(args), {reasonCode: 'activation_unverified'});
  fs.unlinkSync(guide);
  await assert.rejects(loadUiSkills(args), {reasonCode: 'activation_unverified'});
});

for (const [revision, valid] of [
  ['a'.repeat(40), true], ['b'.repeat(64), true], ['a'.repeat(39), false],
  ['b'.repeat(65), false], ['A'.repeat(40), false],
]) {
  test(`material revision ${revision[0]} × ${revision.length} is ${valid ? 'accepted' : 'refused'}`, async t => {
    const {home, hostHome} = fixture(t, revision);
    const {loadUiSkills} = await implementation();
    const loaded = loadUiSkills({hostHome, userHome: home, role: implementer, surfaces: ['web']});
    if (valid) assert.equal((await loaded).materials[0].version, revision);
    else await assert.rejects(loaded, {reasonCode: 'activation_unverified'});
  });
}

for (const [name, damage] of Object.entries({
  moved: f => fs.renameSync(f.executable, f.executable + '.moved'),
  replaced: f => fs.writeFileSync(f.executable, '#!/bin/sh\nexit 1\n'),
  'non-executable': f => fs.chmodSync(f.executable, 0o600),
  symlinked: f => {
    const target = f.executable + '.target';
    fs.renameSync(f.executable, target);
    fs.symlinkSync(target, f.executable);
  },
})) {
  test(`a ${name} browser program is missing`, {skip: name === 'non-executable' && process.platform === 'win32' && 'POSIX-only: file mode bits decide executability, chmod has no effect on win32'}, async t => {
    const f = fixture(t);
    const {readAgentBrowserProgram} = await implementation();
    assert.deepEqual(await readAgentBrowserProgram(f.home), f.program);
    damage(f);
    assert.equal(await readAgentBrowserProgram(f.home), null);
  });
}

test('brief heading, size and examples hold for all roles and surfaces', async t => {
  const {references, program} = fixture(t);
  const {renderUiBrief} = await implementation();
  for (const role of [implementer, tester]) for (const surfaces of combinations) {
    for (const delivery of ['native', 'bridge', 'standalone']) for (const installed of [null, program]) {
      const text = renderUiBrief({role, surfaces, references, program: installed, delivery});
      assert.equal(text.split('\n')[0], '## ARC UI skills (required)');
      assert.ok(Buffer.byteLength(text) <= 8192);
      const {evidence} = parseUiEvidenceBlock(Buffer.from(text));
      const fields = surfaces[0] === 'none' ? [] : role === implementer
        ? [...(surfaces.length === 1 && surfaces[0] === 'terminal' ? [] : ['ui-ux-pro-max.search.queries[0]']),
          'ui-ux-pro-max.applied[0]']
        : ['ui-ux-pro-max.checks[0]', ...(installed && surfaces.includes('web') ? ['agent-browser.views[0]'] : [])];
      assert.deepEqual(uiEvidenceProblems({role, surfaces, evidence}).map(({field, problem}) => [field, problem]),
        fields.map(field => [`uiEvidence.materials.${field}`, 'invalid_value']));
    }
  }
});

test('a home with spaces and quotes yields a runnable search command', {skip: process.platform === 'win32' && "POSIX-only: the command is a POSIX sh line with single-quote escaping run through sh -c"}, async t => {
  const {references, program} = fixture(t);
  const {renderUiBrief} = await implementation();
  const options = {role: tester, surfaces: ['web'], references, program};
  const native = renderUiBrief({...options, delivery: 'native'});
  const command = native.split('\n').find(line => line.startsWith('Search: ')).slice(8);
  const run = spawnSync('sh', ['-c', command], {encoding: 'utf8'});
  assert.equal(run.status, 0, run.stderr);
  const programCommand = native.match(/^Run agent-browser as (.+?)\. Do not pass --cdp/m)[1];
  assert.equal(spawnSync('sh', ['-c', programCommand]).status, 0);
  assert.match(native, /unique --session name .* close that session/);
  assert.match(renderUiBrief({...options, delivery: 'bridge'}), /\$ARC_HOST_SERVICES_FILE with --cdp/);
});

test('warnings cover UI paths, absent CDP service and version mismatch', async t => {
  const f = fixture(t);
  const {loadUiSkills, uiSkillsResult} = await implementation();
  const args = {role: tester, surfaces: ['web'], delivery: 'bridge', allowedPaths: [], services: []};
  const loaded = await loadUiSkills({...args, hostHome: f.hostHome, userHome: f.home});
  const result = uiSkillsResult({...args, loaded});
  assert.deepEqual(result.warnings.map(({code}) => code),
    ['browser_service_not_requested', 'agent_browser_version_mismatch']);
  assert.equal(result.delivery, 'runtime');
  assert.equal(result.briefText, null);
  const none = uiSkillsResult({...args, surfaces: ['none'], loaded: null,
    allowedPaths: ['one.CSS', 'UI/two', 'three.jsx', 'views/four', 'five.HTML', 'six.tsx']});
  assert.equal(none.warnings[0].code, 'surface_none_with_ui_paths');
  assert.match(none.warnings[0].detail, /one\.CSS.*UI\/two.*three\.jsx.*views\/four.*five\.HTML/);
  assert.doesNotMatch(none.warnings[0].detail, /six\.tsx/);
});

const validEvidence = {version: 1, materials: {
  [ux]: {status: 'used', checks: [{item: 'Focus', verdict: 'proven', evidence: 'focus.png'}]},
  [browser]: {status: 'unavailable', reason: 'program_missing', detail: 'No binary'},
}};
const standaloneInput = {hostPlatform: 'codex', role: tester, mode: 'final', finalScope: 'initial', uiSurfaces: ['web']};

function snapshotTree(root) {
  return fs.readdirSync(root, {recursive: true}).sort().map(name => {
    const filename = path.join(root, name);
    const stat = fs.statSync(filename);
    return [name, stat.mode, stat.mtimeMs, stat.isFile() ? digest(fs.readFileSync(filename)) : null];
  });
}

function standaloneCall(f, input, viaMcp, extra = {}, env = {}) {
  const script = `
    import {executeWorkflowRequest} from './lib/runtime/command.mjs';
    import {createToolHandler} from './lib/mcp/tools.mjs';
    const {home, input, viaMcp, extra} = JSON.parse(process.argv[1]);
    const options = {env: process.env};
    const request = {command: 'ui-skills', cwd: home, input, ...extra};
    if (viaMcp) {
      const packageVersion = 'test';
      const handler = createToolHandler({
        userHome: home,
        readConfig: () => ({enabled: true, homes: {codex: home}, env: process.env, packageVersion}),
        readCore: () => ({state: 'ready', manifest: {packageVersion, runtimeHash: 'sha256:' + 'a'.repeat(64)}}),
        loadRuntime: () => ({executeWorkflowRequest}),
      });
      const result = await handler('arc_ui_skills', {platform: 'codex', cwd: home, input});
      console.log(result.content[0].text);
    } else {
      console.log(JSON.stringify(await executeWorkflowRequest(request, options)));
    }
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script,
    JSON.stringify({home: f.home, input, viaMcp, extra})], {encoding: 'utf8',
    env: {...process.env, HOME: f.home, ...(process.platform === 'win32' ? {USERPROFILE: f.home} : {}), CODEX_HOME: f.hostHome, ARC_BRIDGE_CHILD: '', ...env}});
  assert.equal(child.status, 0, child.stderr);
  return JSON.parse(child.stdout);
}

for (const viaMcp of [false, true]) {
  test(`Standalone rows 10.4 and no writes via ${viaMcp ? 'MCP handler' : 'runtime'}`, t => {
    const f = fixture(t);
    const before = snapshotTree(f.home);
    const call = input => standaloneCall(f, {...standaloneInput, ...input}, viaMcp);
    const prepared = call({});
    assert.deepEqual([prepared.exitCode, prepared.result.decision, prepared.result.phase], [0, 'allow', 'prepare']);
    assert.equal(prepared.result.uiSkills.delivery, 'brief');
    assert.match(prepared.result.uiSkills.briefText, /Run agent-browser as/);
    const none = call({uiSurfaces: ['none']});
    assert.equal(none.result.uiSkills.delivery, 'none');
    assert.equal(none.result.uiSkills.briefText, null);
    const exampleEvidence = parseUiEvidenceBlock(Buffer.from(prepared.result.uiSkills.briefText)).evidence;
    for (const [input, code, field, problem] of [
      [{uiEvidence: exampleEvidence}, 'ui_evidence_required', 'uiEvidence.materials.ui-ux-pro-max.checks[0]', 'invalid_value'],
      [{uiEvidence: null}, 'ui_evidence_required', 'uiEvidence', 'missing'],
      [{uiEvidence: {}}, 'ui_evidence_required', 'uiEvidence.version', 'missing'],
      [{uiSurfaces: ['WEB']}, 'invalid_request', 'uiSurfaces', 'invalid_value'],
      [{executionEnvironment: 'codex-cli'}, 'invalid_request', 'executionEnvironment', 'not_allowed'],
      [{uiSurfaces: ['none'], uiEvidence: validEvidence}, 'invalid_request', 'uiEvidence', 'not_allowed'],
    ]) {
      const rejected = call(input);
      assert.deepEqual([rejected.exitCode, rejected.result.decision, rejected.result.reasons?.[0]?.code],
        [2, 'deny', code]);
      assert.ok(rejected.result.invalidFields.some(item => item.field === field && item.problem === problem));
      if (code === 'ui_evidence_required') assert.equal(rejected.result.reasons[0].releaseCondition,
        'Ask the same worker to return the complete UI evidence block, then call arc_ui_skills again with it. Do not use the result as acceptance evidence until the check allows it.');
    }
    const checked = call({uiEvidence: validEvidence});
    assert.deepEqual([checked.exitCode, checked.result.decision, checked.result.phase], [0, 'allow', 'check']);
    assert.deepEqual(snapshotTree(f.home), before);
    fs.rmSync(f.references, {recursive: true});
    const damaged = snapshotTree(f.home);
    const held = call({});
    assert.deepEqual([held.exitCode, held.result.decision, held.result.reasons[0].code], [3, 'hold', 'activation_unverified']);
    assert.deepEqual(call({uiEvidence: validEvidence}), checked);
    assert.deepEqual(snapshotTree(f.home), damaged);
  });
}

test('Standalone rejects workflow, slug and bridge children', t => {
  const f = fixture(t);
  for (const [field, value] of [['workflowId', 'workflow'], ['slug', 'task']]) {
    const rejected = standaloneCall(f, standaloneInput, false, {[field]: value});
    assert.equal(rejected.exitCode, 2);
    assert.deepEqual(rejected.result.invalidFields.map(item => [item.field, item.problem]),
      [[field === 'workflowId' ? 'workflow' : field, 'not_allowed']]);
  }
  for (const viaMcp of [false, true]) {
    const rejected = standaloneCall(f, standaloneInput, viaMcp, {}, {ARC_BRIDGE_CHILD: '1'});
    assert.equal(rejected.exitCode, 2);
    assert.equal(rejected.result.reasons?.[0]?.code, 'invalid_request');
  }
});

test('Standalone is unsupported through the CLI command entry point', async () => {
  const {runWorkflowCommand} = await import('../../lib/runtime/command.mjs');
  let text = '';
  const exitCode = await runWorkflowCommand(['ui-skills'], {output: {write: chunk => { text += chunk; }}});
  assert.equal(exitCode, 2);
  assert.equal(JSON.parse(text).reasonCode, 'cli_command_not_supported');
});

// The segment directory is the cleanup quarantine root, so it must be owned by the current user: private on win32.
async function privateSegment(f) {
  if (process.platform !== 'win32') return f.home;
  const segment = path.join(f.home, 'segment');
  await mkdirPrivate(segment);
  return segment;
}

test('bridge material copies contain only verified files with private modes', async t => {
  const f = fixture(t);
  const segment = await privateSegment(f);
  const {loadUiSkills, copyUiSkills, removeUiSkills} = await implementation();
  const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: tester, surfaces: ['web']});
  fs.writeFileSync(path.join(f.references, ux, 'unlisted.md'), 'unlisted');
  const copy = await copyUiSkills({loaded, segmentDirectory: segment});
  assert.equal(copy.directory, path.join(segment, 'ui-skills'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(copy.directory).mode & 0o777, 0o700);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(copy.directory, browser, 'core')).mode & 0o777, 0o700);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(copy.directory, ux, 'guide.md')).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(copy.directory, browser, 'core/guide.md'), 'utf8'), '# Core');
  assert.equal(fs.existsSync(path.join(copy.directory, ux, 'unlisted.md')), false);
  assert.equal(fs.existsSync(path.join(copy.directory, ux, 'provenance.json')), false);
  await assert.rejects(copyUiSkills({loaded, segmentDirectory: segment}), {code: 'EEXIST'});
  assert.equal(await removeUiSkills(copy), true);
  assert.equal(fs.existsSync(copy.directory), false);
});

test('bridge material copy failure removes its partial directory', async t => {
  const f = fixture(t);
  const segment = await privateSegment(f);
  const {loadUiSkills, copyUiSkills} = await implementation();
  const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['terminal']});
  fs.writeFileSync(path.join(f.references, ux, 'scripts/search.py'), 'damaged after load');
  await assert.rejects(copyUiSkills({loaded, segmentDirectory: segment}));
  assert.equal(fs.existsSync(path.join(segment, 'ui-skills')), false);
});

test('bridge cleanup uses the original identity for current and leftover materials', async t => {
  const f = fixture(t);
  const segment = await privateSegment(f);
  const {loadUiSkills, copyUiSkills, removeUiSkills, removeLeftoverUiSkills} = await implementation();
  const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['terminal']});
  assert.equal(await removeLeftoverUiSkills(segment), true);
  const copy = await copyUiSkills({loaded, segmentDirectory: segment});
  fs.renameSync(copy.directory, copy.directory + '-old');
  fs.mkdirSync(copy.directory);
  fs.writeFileSync(path.join(copy.directory, 'keep'), 'replacement');
  assert.equal(await removeUiSkills(copy), false);
  assert.equal(await removeLeftoverUiSkills(segment), false);
  assert.equal(fs.readFileSync(path.join(copy.directory, 'keep'), 'utf8'), 'replacement');
  fs.renameSync(copy.directory, copy.directory + '-replacement');
  fs.renameSync(copy.directory + '-old', copy.directory);
  assert.equal(await removeLeftoverUiSkills(segment), true);
  assert.equal(fs.existsSync(copy.directory), false);
});

test('standalone arc_ui_skills validates tester mode and finalScope', t => {
  const f = fixture(t);
  const base = {hostPlatform: 'codex', role: tester, uiSurfaces: ['web']};
  for (const [extra, field, problem, expected] of [
    [{}, 'mode', 'missing', 'task, final, baseline'],
    [{mode: 'x'}, 'mode', 'invalid_value', 'task, final, baseline'],
    [{role: implementer, mode: 'task'}, 'mode', 'not_allowed', 'arc_tester only'],
    [{mode: 'final'}, 'finalScope', 'missing', 'initial, shard, recheck'],
    [{mode: 'final', finalScope: 'x'}, 'finalScope', 'invalid_value', 'initial, shard, recheck'],
    [{mode: 'task', finalScope: 'initial', uiSurfaces: ['none']}, 'finalScope', 'not_allowed', 'arc_tester mode final only'],
    [{mode: 'task', finalScope: 'initial'}, 'finalScope', 'not_allowed', 'arc_tester mode final only'],
    [{mode: 'task', uiSurfaces: ['none'], uiEvidence: validEvidence}, 'uiEvidence', 'not_allowed', 'UI surfaces only'],
    [{mode: 'baseline'}, 'uiSurfaces', 'invalid_value', '["none"] unless mode is final with finalScope initial or recheck'],
  ]) {
    const {result} = standaloneCall(f, {...base, ...extra}, false);
    assert.equal(result.decision, 'deny');
    assert.equal(result.reasons[0].code, 'invalid_request');
    assert.deepEqual(result.invalidFields, [{field, problem, expected}]);
  }
});

test('standalone task tester with none prepares nothing', t => {
  const f = fixture(t);
  const {finalScope, ...input} = standaloneInput;
  const {result} = standaloneCall(f, {...input, mode: 'task', uiSurfaces: ['none']}, false);
  assert.equal(result.decision, 'allow');
  assert.equal(result.phase, 'prepare');
  assert.deepEqual(result.uiSkills, {surfaces: ['none'], delivery: 'none', briefText: null, materials: [], warnings: []});
});

test('standalone final initial tester passes prepare and check', t => {
  const f = fixture(t);
  const {result: prepared} = standaloneCall(f, standaloneInput, false);
  assert.equal(prepared.decision, 'allow');
  assert.equal(prepared.phase, 'prepare');
  assert.equal(prepared.uiSkills.delivery, 'brief');
  const {result: checked} = standaloneCall(f, {...standaloneInput, uiEvidence: validEvidence}, false);
  assert.deepEqual([checked.decision, checked.phase], ['allow', 'check']);
});

test('standalone shard tester with UI paths gets no warning and standalone has no surface warning', t => {
  const f = fixture(t);
  const input = {...standaloneInput, uiSurfaces: ['none'], allowedPaths: ['src/app.tsx']};
  const {result: shard} = standaloneCall(f, {...input, finalScope: 'shard'}, false);
  assert.equal(shard.decision, 'allow');
  assert.deepEqual(shard.uiSkills.warnings, []);
  const {result: initial} = standaloneCall(f, input, false);
  assert.equal(initial.decision, 'allow');
  assert.deepEqual(initial.uiSkills.warnings, [{code: 'surface_none_with_ui_paths', detail: 'src/app.tsx'}]);
});

// Virtual win32 segment: lstat/open/rename are mocked, exact identities come from the injected native.
function virtualSegment(t, state = {identityFile: null}) {
  const segment = 'C:\\seg';
  const key = name => name.replaceAll('/', '\\');
  const ids = new Map([[segment, 5n], [segment + '\\ui-skills', 2n ** 60n + 1n]]);
  const handles = new Map(), opened = [], written = new Map(), unlinked = [];
  const missing = () => Object.assign(Error('missing'), {code: 'ENOENT'});
  const realRm = fsp.rm;
  t.mock.method(fsp, 'realpath', async name => name);
  t.mock.method(fsp, 'lstat', async name => {
    const ino = ids.get(key(name));
    if (ino === undefined) throw missing();
    return {isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, uid: 0, size: 0, mtimeMs: 0, ctimeMs: 0, dev: 1, ino: Number(ino)};
  });
  t.mock.method(fsp, 'open', async name => {
    if (key(name) !== segment + '\\ui-skills.identity.json' || state.identityFile === null) throw missing();
    return {stat: async () => ({isFile: () => true}), readFile: async () => Buffer.from(state.identityFile), close: async () => {}};
  });
  t.mock.method(fsp, 'writeFile', async (name, data) => { written.set(key(name), String(data)); });
  t.mock.method(fsp, 'unlink', async name => { unlinked.push(key(name)); });
  t.mock.method(fsp, 'rename', async (from, to) => { ids.set(key(to), ids.get(key(from))); ids.delete(key(from)); });
  t.mock.method(fsp, 'rm', async name => { ids.delete(key(name)); });
  t.mock.method(fsp, 'rmdir', async name => { ids.delete(key(name)); });
  const mkdirs = [];
  const created = new Map();
  const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-virtual-segment-'));
  // Hooks still see the fsp.rm mock above, so this removal is given the real one.
  t.after(() => removeTree(scratchDir, {rm: target => realRm(target, {recursive: true, force: true})}));
  const native = {
    openRoot(name) {
      if (!ids.has(key(name))) throw missing();
      const fd = fs.openSync(os.devNull, 'r');
      handles.set(fd, key(name)); opened.push(fd);
      return fd;
    },
    fstat: fd => ({dev: 1n, ino: ids.get(handles.get(fd)), mode: 0n}),
    ownerIsCurrentUser: () => true,
    // New private files land in a real temp file so the written bytes can be read back.
    openNoFollowFd(name) {
      const file = path.join(scratchDir, String(created.size));
      created.set(key(name), file);
      return fs.openSync(file, 'w+');
    },
    mkdir(fd, name, mode) { mkdirs.push({name, mode}); ids.set(handles.get(fd) + '\\' + name, 2n ** 60n + 2n); },
  };
  return {state, segment, ids, native, options: {platform: 'win32', native}, opened, written, unlinked, mkdirs,
    read: name => created.has(name) ? fs.readFileSync(created.get(name), 'utf8') : written.get(name)};
}

test('T5c-ui-identity-file: win32 leftover cleanup reads decimal strings as BigInt', {skip: process.platform === 'win32' && 'the virtual segment mocks fs.promises.open, but on a real win32 host the identity file is read through the native openNoFollow'}, async t => {
  const {removeLeftoverUiSkills} = await implementation();
  const w = virtualSegment(t, {identityFile: JSON.stringify({dev: '1', ino: String(2n ** 60n + 1n)})});
  assert.equal(await removeLeftoverUiSkills(w.segment, w.options), true);
  assert.equal(w.ids.has(w.segment + '\\ui-skills'), false);
  assert.deepEqual(w.unlinked, [w.segment + '\\ui-skills.identity.json']);
  for (const fd of w.opened) assert.throws(() => fs.closeSync(fd), {code: 'EBADF'});
});

test('T5c-ui-identity-file: real win32 files with a decimal identity file are cleaned up as BigInt', {skip: process.platform !== 'win32' && 'real Windows folders and identities only'}, async t => {
  const {removeLeftoverUiSkills} = await implementation();
  const {mkdirPrivate, directoryIdentity} = await import('../../lib/runtime/host-native.mjs');
  // realpath: the product compares the segment with its realpath, so an 8.3 Temp (RUNNER~1) would never match.
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-ui-')));
  t.after(() => removeTree(base));
  const segment = path.join(base, 'segment');
  await mkdirPrivate(segment);
  const directory = path.join(segment, 'ui-skills');
  await mkdirPrivate(directory);
  const {dev, ino} = directoryIdentity(directory);
  const identityFile = path.join(segment, 'ui-skills.identity.json');
  fs.writeFileSync(identityFile, JSON.stringify({dev: String(dev), ino: String(ino)}), {mode: 0o600});
  assert.equal(await removeLeftoverUiSkills(segment), true, `segment=${segment} realpath=${fs.realpathSync(segment)} dir=${fs.existsSync(directory)} identity=${JSON.stringify({dev: String(dev), ino: String(ino)})}`);
  assert.equal(fs.existsSync(directory), false);
  assert.equal(fs.existsSync(identityFile), false);
  // A wrong identity must keep the folder.
  await mkdirPrivate(directory);
  fs.writeFileSync(identityFile, JSON.stringify({dev: String(dev), ino: String(ino + 1n)}), {mode: 0o600});
  assert.equal(await removeLeftoverUiSkills(segment), false);
  assert.equal(fs.existsSync(directory), true);
});

test('T5c-ui-identity-file: win32 leftover cleanup rejects non-decimal or numeric identity files', async t => {
  const {removeLeftoverUiSkills} = await implementation();
  const w = virtualSegment(t);
  for (const text of [
    JSON.stringify({dev: '1', ino: '12a'}), JSON.stringify({dev: '1', ino: '-5'}), JSON.stringify({dev: '1', ino: ''}),
    JSON.stringify({dev: 1, ino: 5}), JSON.stringify({dev: '1', ino: '5', extra: '1'}), JSON.stringify({dev: '1'}),
    JSON.stringify({dev: '1', ino: String(2n ** 60n)}),
  ]) {
    w.state.identityFile = text;
    assert.equal(await removeLeftoverUiSkills(w.segment, w.options), false, text);
    assert.equal(w.ids.has(w.segment + '\\ui-skills'), true, text);
  }
});

test('T5c-ui-identity-file: win32 copy writes decimal strings and cleanup uses the BigInt identity', async t => {
  const {copyUiSkills} = await implementation();
  const w = virtualSegment(t);
  w.ids.delete(w.segment + '\\ui-skills');
  const copy = await copyUiSkills({loaded: {references: '', materials: [], program: null}, segmentDirectory: w.segment}, w.options);
  assert.equal(typeof copy.identity.ino, 'bigint');
  const file = JSON.parse(w.read(w.segment + '\\ui-skills.identity.json'));
  assert.deepEqual(file, {dev: '1', ino: String(copy.identity.ino)});
  assert.match(file.ino, /^\d+$/);
});

test('T5c-ui-private-directory: win32 copy creates ui-skills with mkdirPrivate', async t => {
  const {copyUiSkills} = await implementation();
  const w = virtualSegment(t);
  w.ids.delete(w.segment + '\\ui-skills');
  await copyUiSkills({loaded: {references: '', materials: [], program: null}, segmentDirectory: w.segment}, w.options);
  assert.deepEqual(w.mkdirs, [{name: 'ui-skills', mode: 0o700}]);
  for (const fd of w.opened) assert.throws(() => fs.closeSync(fd), {code: 'EBADF'});
});

test('T5c-posix-unchanged: POSIX identity file keeps JSON numbers and rejects strings', {skip: process.platform === 'win32' && "POSIX-only: numeric identity JSON comes from fs.lstat numbers; a real win32 host writes BigInt decimal strings (covered by the T5c-ui-identity-file tests)"}, async t => {
  const f = fixture(t);
  const {loadUiSkills, copyUiSkills, removeLeftoverUiSkills} = await implementation();
  const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['terminal']});
  const copy = await copyUiSkills({loaded, segmentDirectory: f.home});
  const file = path.join(f.home, 'ui-skills.identity.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {dev: copy.identity.dev, ino: copy.identity.ino});
  assert.equal(typeof copy.identity.ino, 'number');
  fs.writeFileSync(file, JSON.stringify({dev: String(copy.identity.dev), ino: String(copy.identity.ino)}));
  assert.equal(await removeLeftoverUiSkills(f.home), false);
  fs.writeFileSync(file, JSON.stringify(copy.identity));
  assert.equal(await removeLeftoverUiSkills(f.home), true);
});

test('T5c-posix-unchanged: POSIX removal also deletes the identity file when ino exceeds 2^53', {skip: process.platform === 'win32' && "POSIX-only: injects an inode above 2^53 through a numeric lstat; a real win32 host reads the identity through the native BigInt path"}, async t => {
  const f = fixture(t);
  const {loadUiSkills, copyUiSkills, removeUiSkills} = await implementation();
  const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['terminal']});
  const original = fsp.lstat.bind(fsp);
  let real;
  t.mock.method(fsp, 'lstat', async name => {
    const stat = await original(name);
    if (String(name).endsWith('ui-skills')) real = stat.ino;
    return stat.isDirectory() && stat.ino === real ? Object.assign(stat, {ino: 2 ** 60}) : stat;
  });
  const copy = await copyUiSkills({loaded, segmentDirectory: f.home});
  assert.equal(copy.identity.ino, 2 ** 60);
  assert.equal(await removeUiSkills(copy), true);
  assert.equal(fs.existsSync(copy.directory), false);
  assert.equal(fs.existsSync(path.join(f.home, 'ui-skills.identity.json')), false);
});

test('T5c-ui-private-directory: real Windows copy, identity file and cleanup',
  {skip: process.platform !== 'win32' && 'requires Windows security descriptors'}, async t => {
    const {directoryIdentity, isOwnedByCurrentUser, mkdirPrivate, openDirectoryNoFollowSync} =
      await import('../../lib/runtime/host-native.mjs');
    const {loadUiSkills, copyUiSkills, removeUiSkills, removeLeftoverUiSkills} = await implementation();
    const f = fixture(t);
    const loaded = await loadUiSkills({hostHome: f.hostHome, userHome: f.home, role: implementer, surfaces: ['terminal']});
    const segment = path.join(await fs.promises.realpath(os.tmpdir()), 'arc-ui-seg-' + process.pid + '-' + Date.now());
    await mkdirPrivate(segment);
    t.after(() => removeTree(segment));
    const identityFile = path.join(segment, 'ui-skills.identity.json');
    const copy = await copyUiSkills({loaded, segmentDirectory: segment});
    const written = JSON.parse(fs.readFileSync(identityFile, 'utf8'));
    const id = directoryIdentity(copy.directory);
    assert.match(written.dev, /^\d+$/);
    assert.match(written.ino, /^\d+$/);
    assert.deepEqual({dev: BigInt(written.dev), ino: BigInt(written.ino)}, id);
    assert.deepEqual(copy.identity, id);
    const fd = openDirectoryNoFollowSync(copy.directory);
    try { assert.equal(isOwnedByCurrentUser(fd), true); } finally { fs.closeSync(fd); }
    assert.equal(await removeUiSkills(copy), true);
    assert.equal(fs.existsSync(copy.directory), false);
    assert.equal(fs.existsSync(identityFile), false);
    await copyUiSkills({loaded, segmentDirectory: segment});
    assert.equal(await removeLeftoverUiSkills(segment), true);
    assert.equal(fs.existsSync(path.join(segment, 'ui-skills')), false);
  });
