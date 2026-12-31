import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import nodeFs, {renameSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess, {spawnSync} from 'node:child_process';
import {syncBuiltinESMExports} from 'node:module';
import {Readable} from 'node:stream';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';
import {observeWorkspace} from '../../lib/management/workflow.mjs';
import {createGitRunner} from '../../lib/watch/git.mjs';
import {observeCooperativeTarget} from '../../lib/runtime/scope.mjs';
import {readCooperativeChanges} from '../../lib/runtime/verification.mjs';
import {DEFAULT_POLICY, CODEX_DELEGATION_CALL_NAMES} from '../../lib/runtime/role-dispatch-policy.mjs';
import * as dispatchPolicy from '../../lib/runtime/role-dispatch-policy.mjs';
import {grokConfigSecurityProjection} from '../../lib/runtime/grok-sandbox.mjs';
import {resolveGit} from '../../lib/runtime/local-cli.mjs';
import * as roleObserve from '../../lib/runtime/role-observe.mjs';
import {
  createLineParser, normalizeClaudeStreamEvent, normalizeCodexStreamEvent, eventRecord, matchModel, evaluateClaudeInit,
  readClaudeTranscriptEffort, readCodexTurnContext, evaluateCodexContext, classifyFailure, snapshotWorktree, detectViolations,
  snapshotControlFiles, allowedPathsCoverControl
} from '../../lib/runtime/role-observe.mjs';
import {describeFailure, withDiagnostics} from './role-fixtures.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const FIXTURES = fileURLToPath(new URL('./fixtures/role-bridge/', import.meta.url));
const fixtureLines = async name => (await fs.readFile(path.join(FIXTURES, name), 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
const tempDir = async t => {
  const dir = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'arc-observe-'));
  t.after(async () => { spawnSync('chmod', ['-R', 'u+rwx', dir]); await removeTree(dir); });
  return dir;
};
const git = (cwd, ...args) => {
  const env = {...process.env, HOME: path.dirname(cwd), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1'};
  const r = spawnSync('git', ['--no-optional-locks', ...args], {cwd, env, encoding: 'utf8'});
  if (r.status !== 0) throw Error(`${r.stderr || `git ${args.join(' ')} exited ${r.status} in ${cwd}`}\n${describeFailure({command: {file: 'git', args, cwd, result: r}})}`);
  return r.stdout;
};
const makeRepo = async t => {
  const dir = path.join(await tempDir(t), 'repo');
  await fs.mkdir(dir);
  git(dir, 'init', '-q'); git(dir, 'config', 'user.email', 't@example.com'); git(dir, 'config', 'user.name', 't');
  await fs.mkdir(path.join(dir, 'src')); await fs.mkdir(path.join(dir, 'docs'));
  await fs.writeFile(path.join(dir, 'src/a.txt'), 'a\n'); await fs.writeFile(path.join(dir, 'docs/b.txt'), 'b\n'); await fs.writeFile(path.join(dir, 'dirty.txt'), 'clean\n');
  git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'init');
  await fs.writeFile(path.join(dir, 'dirty.txt'), 'pre-existing local edit\n'); await fs.writeFile(path.join(dir, 'untracked-before.txt'), 'u\n');
  return dir;
};

test('fixture git uses a temporary HOME and disables global and system config', async t => {
  const dir = await makeRepo(t);
  // Git's shell maps a Windows HOME to an MSYS path (/c/..., or /tmp for Temp); cygpath -w gives the real one.
  const home = process.platform === 'win32' ? '$(cygpath -w "$HOME")' : '$HOME';
  const env = git(dir, '-c', `alias.fixture-env=!printf "%s\\n" "${home}" "$GIT_CONFIG_GLOBAL" "$GIT_CONFIG_NOSYSTEM"`, 'fixture-env');
  assert.deepEqual(env.trimEnd().split('\n'), [path.dirname(dir), '/dev/null', '1']);
});

test('line parser joins split chunks, ignores non-JSON and flags lines over 1 MiB', () => {
  const seen = [];
  const parser = createLineParser(value => seen.push(value));
  const line = JSON.stringify({type: 'x', text: 'héllo'});
  const bytes = Buffer.from(line + '\n');
  parser.push(bytes.subarray(0, 7)); parser.push(bytes.subarray(7, 20)); parser.push(bytes.subarray(20));
  parser.push(Buffer.from('not json at all\n{"type":"y"}\n[1,2]\n"str"\n\n'));
  parser.push(Buffer.from('{"type":"tail"}'));
  assert.deepEqual(seen, [{type: 'x', text: 'héllo'}, {type: 'y'}]);
  parser.end();
  assert.deepEqual(seen.at(-1), {type: 'tail'});
  assert.equal(parser.overflow, false);
  assert.ok(parser.ignored >= 3);

  const big = [], p2 = createLineParser(value => big.push(value), {maxLineBytes: 1048576});
  const chunk = Buffer.alloc(300000, 'a');
  p2.push(Buffer.from('{"type":"before"}\n')); p2.push(Buffer.from('{"k":"')); for (let i = 0; i < 5; i++) p2.push(chunk); p2.push(Buffer.from('"}\n{"type":"after"}\n'));
  p2.end();
  assert.deepEqual(big, [{type: 'before'}, {type: 'after'}]);
  assert.equal(p2.overflow, true);
  const p3 = createLineParser(() => {}, {maxLineBytes: 10}); p3.push(Buffer.alloc(50, 'b')); p3.end();
  assert.equal(p3.overflow, true);
});

test('line parser discards empty chunks while buffering a split line', t => {
  const concat = t.mock.method(Buffer, 'concat');
  const seen = [];
  const parser = createLineParser(value => seen.push(value));
  const empty = Buffer.alloc(0);

  parser.push(Buffer.from('{"a":'));
  for (let i = 0; i < 10; i++) parser.push(empty);
  parser.push(Buffer.from('1}\n'));

  assert.deepEqual(seen, [{a: 1}]);
  const emptyParts = concat.mock.calls.flatMap(call => call.arguments[0]).filter(part => part.length === 0);
  assert.equal(emptyParts.length, 0, 'empty chunks must not be retained for line assembly');
});

test('Claude init/result normalize from fixtures; eventRecord drops result text', async () => {
  const [init] = await fixtureLines('claude-init.jsonl'), [result] = await fixtureLines('claude-result.jsonl');
  const n = normalizeClaudeStreamEvent(init);
  assert.deepEqual(n, {kind: 'init', sessionId: init.session_id, model: 'claude-haiku-5-5', tools: ['Bash'], permissionMode: 'default'});
  const r = normalizeClaudeStreamEvent(result);
  assert.equal(r.kind, 'result'); assert.equal(r.isError, false); assert.equal(r.resultText, 'G1 DONE'); assert.equal(r.sessionId, init.session_id);
  assert.equal(normalizeClaudeStreamEvent({...result, is_error: true}).isError, true);
  assert.equal(normalizeClaudeStreamEvent({type: 'assistant', message: {}}).kind, 'other');
  assert.equal(normalizeClaudeStreamEvent(null), null);
  assert.equal(normalizeClaudeStreamEvent('text'), null);
  const record = eventRecord(r);
  assert.ok(!('resultText' in record) && !JSON.stringify(record).includes('G1 DONE'));
  assert.equal(record.kind, 'result');
  assert.ok(!('message' in eventRecord({kind: 'warning', message: 'secret text'})));
});

test('Codex thread/turn events normalize and type=error warning items are warnings', async () => {
  const events = (await fixtureLines('codex-exec.jsonl')).map(normalizeCodexStreamEvent);
  assert.deepEqual(events[0], {kind: 'thread', threadId: '01a1c596-43f9-77a0-b0bb-3cfcdd195652'});
  assert.equal(events[1].kind, 'warning'); assert.match(events[1].message, /Under-development features/);
  assert.equal(events[2].kind, 'other');
  assert.equal(events.at(-1).kind, 'turn_completed');
  assert.equal(events.filter(e => e.kind === 'turn_completed').length, 1);
  const failed = normalizeCodexStreamEvent({type: 'turn.failed', error: {message: 'boom'}});
  assert.deepEqual(failed, {kind: 'turn_failed', message: 'boom'});
  assert.equal(normalizeCodexStreamEvent({type: 'error', message: 'stream warn'}).kind, 'warning');
  assert.equal(normalizeCodexStreamEvent([]), null);
  assert.ok(!('message' in eventRecord(events[1])));
  assert.equal(eventRecord(events[0]).threadId, '01a1c596-43f9-77a0-b0bb-3cfcdd195652');
});

test('matchModel follows D6', () => {
  assert.equal(matchModel('haiku', 'claude-haiku-5-5'), true);
  assert.equal(matchModel('opus', 'claude-sonnet-5'), false);
  assert.equal(matchModel('claude-haiku-5-5', 'claude-haiku-5-5'), true);
  assert.equal(matchModel('gpt-5.5', 'gpt-5.5-mini'), false);
  assert.equal(matchModel('haiku', 'claude-haikux-5'), false);
  assert.equal(matchModel('haiku', undefined), false);
});

test('evaluateClaudeInit detects extra tool, mcp__ tool, wrong permissionMode and model mismatch', () => {
  const expected = {tools: ['Read', 'Grep'], permissionMode: 'default', model: 'haiku'};
  const init = {kind: 'init', sessionId: 's1', model: 'claude-haiku-5-5', tools: ['Grep', 'Read'], permissionMode: 'default'};
  const ok = evaluateClaudeInit({init, expected});
  assert.equal(ok.reason, null);
  assert.equal(ok.claims.identity.level, 'runtime-observed');
  assert.equal(ok.claims.model.level, 'runtime-observed'); assert.equal(ok.claims.model.observed, 'claude-haiku-5-5');
  assert.equal(ok.claims.permissions.level, 'runtime-observed');
  for (const bad of [{tools: ['Read', 'Grep', 'Bash']}, {tools: ['Read', 'Grep', 'mcp__srv__tool']}, {tools: ['Read']}, {permissionMode: 'acceptEdits'}]) {
    const r = evaluateClaudeInit({init: {...init, ...bad}, expected});
    assert.equal(r.reason, 'permission_scope_mismatch', JSON.stringify(bad));
    assert.notEqual(r.claims.permissions.level, 'runtime-observed');
  }
  const wrongModel = evaluateClaudeInit({init: {...init, model: 'claude-sonnet-5'}, expected});
  assert.equal(wrongModel.reason, 'model_effort_mismatch');
  assert.notEqual(wrongModel.claims.model.level, 'runtime-observed');
  assert.equal(wrongModel.claims.permissions.level, 'runtime-observed');
  assert.equal(evaluateClaudeInit({init: null, expected}).reason, null);
});

test('evaluateClaudeInit accepts only the expected MCP tools', () => {
  const run = 'mcp__bridge_shell__run', other = 'mcp__other__x';
  const evaluate = (tools, expectedTools, mcpTools) => evaluateClaudeInit({
    init: {kind: 'init', sessionId: 's1', model: 'claude-haiku-5-5', tools, permissionMode: 'default'},
    expected: {tools: expectedTools, permissionMode: 'default', model: 'haiku', ...(mcpTools ? {mcpTools} : {})}
  });
  const ok = evaluate(['Read', run], ['Read', run], [run]);
  assert.equal(ok.reason, null);
  assert.equal(ok.claims.permissions.level, 'runtime-observed');
  for (const [label, ...args] of [
    ['expected MCP tool is missing', ['Read'], ['Read', run], [run]],
    ['another MCP tool is present', ['Read', run, other], ['Read', run], [run]],
    ['mcpTools is absent', ['Read', run], ['Read', run], undefined],
    ['MCP tool is in tools but not in mcpTools', ['Read', run, other], ['Read', run, other], [run]]
  ]) {
    const r = evaluate(...args);
    assert.equal(r.reason, 'permission_scope_mismatch', label);
    assert.equal(r.claims.permissions.level, 'unverified', label);
  }
});

test('transcript effort read returns value or null when absent', async t => {
  const claudeHome = await tempDir(t), sessionId = '334250eb-1ecc-4091-b027-c4dd43ccc2fe';
  assert.equal(await readClaudeTranscriptEffort({claudeHome, sessionId}), null);
  const dir = path.join(claudeHome, 'projects', '-work-repo'); await fs.mkdir(dir, {recursive: true});
  await fs.copyFile(path.join(FIXTURES, 'claude-transcript.jsonl'), path.join(dir, `${sessionId}.jsonl`));
  assert.equal(await readClaudeTranscriptEffort({claudeHome, sessionId}), 'low');
  await fs.writeFile(path.join(dir, 'other.jsonl'), '{"effort":"high"}\n');
  assert.equal(await readClaudeTranscriptEffort({claudeHome, sessionId: 'other'}), 'high');
  await fs.writeFile(path.join(dir, 'noeffort.jsonl'), 'garbage\n{"type":"user"}\n');
  assert.equal(await readClaudeTranscriptEffort({claudeHome, sessionId: 'noeffort'}), null);
  assert.equal(await readClaudeTranscriptEffort({claudeHome, sessionId: '../escape'}), null);
});

const placeRollout = async (codexHome, threadId, fixture, depth = 3) => {
  const dir = path.join(codexHome, 'sessions', ...['2026', '11', '10', 'x', 'y'].slice(0, depth)); await fs.mkdir(dir, {recursive: true});
  await fs.copyFile(path.join(FIXTURES, fixture), path.join(dir, `rollout-2026-11-10T13-12-01-${threadId}.jsonl`));
};

test('rollout turn_context yields model, effort, sandbox and approval; spawn function_call sets delegationObserved', async t => {
  const codexHome = await tempDir(t), plain = '01a1c596-43f9-77a0-b0bb-3cfcdd195652', spawn = '01a1c595-429a-7d62-99b9-846844484cfd';
  assert.equal(await readCodexTurnContext({codexHome, threadId: plain, delegationNames: CODEX_DELEGATION_CALL_NAMES}), null);
  await placeRollout(codexHome, plain, 'codex-rollout.jsonl'); await placeRollout(codexHome, spawn, 'codex-rollout-spawn.jsonl');
  assert.deepEqual(await readCodexTurnContext({codexHome, threadId: plain, delegationNames: CODEX_DELEGATION_CALL_NAMES}),
    {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'workspace-write', approvalPolicy: 'never', delegationObserved: false,
      turns: Array(2).fill({model: 'gpt-6-luna', effort: 'low', sandboxMode: 'workspace-write', approvalPolicy: 'never'})});
  const s = await readCodexTurnContext({codexHome, threadId: spawn, delegationNames: CODEX_DELEGATION_CALL_NAMES});
  assert.equal(s.delegationObserved, true); assert.equal(s.model, 'gpt-6-luna');
  assert.equal((await readCodexTurnContext({codexHome, threadId: spawn, delegationNames: ['other_call']})).delegationObserved, false);
  const deep = await tempDir(t); await placeRollout(deep, plain, 'codex-rollout.jsonl', 5);
  assert.equal(await readCodexTurnContext({codexHome: deep, threadId: plain, delegationNames: []}), null);
});

test('evaluateCodexContext caps permissions at operator-attested when G3 failed and records wide writable root when G5 is wide', () => {
  const expected = {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'workspace-write', approvalPolicy: 'never'};
  const context = {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'workspace-write', approvalPolicy: 'never', delegationObserved: false};
  const wide = evaluateCodexContext({context, expected, policy: DEFAULT_POLICY});
  assert.equal(wide.reason, null);
  assert.equal(wide.claims.model.level, 'runtime-observed'); assert.equal(wide.claims.effort.level, 'runtime-observed');
  assert.equal(wide.claims.permissions.level, 'operator-attested', 'user config (MCP) is not controlled, so permissions never reach runtime-observed');
  assert.match(String(wide.claims.permissions.details), /user-config-mcp-not-controlled/);
  assert.match(String(wide.claims.permissions.details), /writable-root-wider-than-worktree/);
  const g3 = evaluateCodexContext({context, expected, policy: {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, G3: 'fail', G5: 'narrow'}}});
  assert.equal(g3.claims.permissions.level, 'operator-attested');
  assert.ok(!String(g3.claims.permissions.details).includes('writable-root-wider-than-worktree'));
  assert.equal(evaluateCodexContext({context: {...context, delegationObserved: true}, expected, policy: DEFAULT_POLICY}).reason, 'delegation_observed');
  assert.equal(evaluateCodexContext({context: {...context, sandboxMode: 'danger-full-access'}, expected, policy: DEFAULT_POLICY}).reason, 'permission_scope_mismatch');
  assert.equal(evaluateCodexContext({context: {...context, approvalPolicy: 'on-request'}, expected, policy: DEFAULT_POLICY}).reason, 'permission_scope_mismatch');
  assert.equal(evaluateCodexContext({context: {...context, model: 'gpt-6-luna-mini'}, expected, policy: DEFAULT_POLICY}).reason, 'model_effort_mismatch');
  const effort = evaluateCodexContext({context: {...context, effort: 'high'}, expected, policy: DEFAULT_POLICY});
  assert.equal(effort.reason, 'model_effort_mismatch'); assert.notEqual(effort.claims.effort.level, 'runtime-observed');
  assert.equal(evaluateCodexContext({context: null, expected, policy: DEFAULT_POLICY}).reason, null);
  assert.equal(evaluateCodexContext({context: null, expected, policy: DEFAULT_POLICY}).claims.model.level, 'unverified');
});

test('classifyFailure distinguishes auth, model, effort, missing terminal and unclassified', () => {
  const base = {exitCode: 1, signal: null, terminal: true, messages: []};
  assert.equal(classifyFailure({...base, messages: ['HTTP 401 Unauthorized']}), 'auth_rejected');
  assert.equal(classifyFailure({...base, messages: ['Not logged in']}), 'auth_rejected');
  assert.equal(classifyFailure({...base, messages: ['The model gpt-x does not exist']}), 'model_rejected');
  assert.equal(classifyFailure({...base, messages: ['model foo is not supported']}), 'model_rejected');
  assert.equal(classifyFailure({...base, messages: ['reasoning effort is not supported']}), 'effort_rejected');
  assert.equal(classifyFailure({...base, messages: ['effort level invalid']}), 'effort_rejected');
  assert.equal(classifyFailure({...base, terminal: false}), 'invalid_output');
  assert.equal(classifyFailure({exitCode: 0, signal: null, terminal: false, messages: []}), 'invalid_output');
  assert.equal(classifyFailure({...base, messages: ['something odd']}), 'execution_failed');
  assert.equal(classifyFailure({exitCode: null, signal: 'SIGSEGV', terminal: true, messages: []}), 'execution_failed');
  assert.equal(classifyFailure({...base, messages: ['author of unauthorizedness']}), 'execution_failed');
});

test('detectViolations on a repo with pre-existing dirty and untracked files', async t => {
  const dir = await makeRepo(t);
  const run = async (role, allowedPaths, change) => {
    const before = await snapshotWorktree(dir);
    await change();
    return detectViolations({role, allowedPaths, before, after: await snapshotWorktree(dir)});
  };
  const snap = await snapshotWorktree(dir);
  assert.match(snap.head, /^[a-f0-9]{40}$/); assert.ok(snap.branch);
  assert.ok(snap.entries.has('dirty.txt') && snap.entries.has('untracked-before.txt'));
  assert.match(snap.entries.get('dirty.txt'), /^ M:[a-f0-9]{64}$/);
  assert.match(snap.entries.get('untracked-before.txt'), /^\?\?:[a-f0-9]{64}$/);

  // Review Focus 3: pre-existing dirty files untouched by a read-only role are not violations
  assert.deepEqual(await run('arc_reviewer', undefined, async () => {}), {reason: null, changedPaths: [], headChanged: false, refsChanged: false, controlChanged: [], toleratedRefs: [], toleratedControl: [], toleratedCommitPaths: [], attributedPaths: []});
  // read-only role edits a tracked file, an already-dirty file, or creates a file
  for (const change of [() => fs.writeFile(path.join(dir, 'src/a.txt'), 'changed\n'), () => fs.writeFile(path.join(dir, 'dirty.txt'), 'edited again\n'), () => fs.writeFile(path.join(dir, 'new.txt'), 'n\n'), () => fs.rm(path.join(dir, 'untracked-before.txt'))]) {
    const result = await run('arc_scouter', undefined, change);
    assert.equal(result.reason, 'permission_violation_observed'); assert.equal(result.changedPaths.length, 1);
  }
  git(dir, 'checkout', '--', 'src/a.txt');
  // Implementer inside allowedPaths (file entry and directory prefix)
  assert.equal((await run('arc_implementer', ['src/'], () => fs.writeFile(path.join(dir, 'src/a.txt'), 'impl\n'))).reason, null);
  assert.equal((await run('arc_implementer', ['src/a.txt', 'src/new.txt'], () => fs.writeFile(path.join(dir, 'src/new.txt'), 'x\n'))).reason, null);
  // Implementer outside allowedPaths, untracked outside, and a sibling prefix that is not a directory match
  const outside = await run('arc_implementer', ['src/'], () => fs.writeFile(path.join(dir, 'docs/b.txt'), 'out\n'));
  assert.equal(outside.reason, 'permission_violation_observed'); assert.deepEqual(outside.changedPaths, ['docs/b.txt']);
  assert.equal((await run('arc_implementer', ['src/'], () => fs.writeFile(path.join(dir, 'untracked-new.txt'), 'x'))).reason, 'permission_violation_observed');
  assert.equal((await run('arc_implementer', ['src/'], () => fs.writeFile(path.join(dir, 'srcx.txt'), 'x'))).reason, 'permission_violation_observed');
  // Tester with empty or missing allowedPaths: any change is a violation
  assert.equal((await run('arc_tester', [], () => fs.writeFile(path.join(dir, 'tester.txt'), 'x'))).reason, 'permission_violation_observed');
  assert.equal((await run('arc_tester', undefined, () => fs.writeFile(path.join(dir, 'qa2.txt'), 'x'))).reason, 'permission_violation_observed');
  assert.equal((await run('arc_tester', [], async () => {})).reason, null);
  // HEAD change
  const committed = await run('arc_implementer', ['src/', 'docs/', 'dirty.txt', 'tester.txt', 'qa2.txt', 'new.txt', 'untracked-new.txt', 'srcx.txt', 'untracked-before.txt'], async () => { git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'role commit'); });
  assert.equal(committed.headChanged, true); assert.equal(committed.reason, 'permission_violation_observed');
  const branched = await run('arc_reviewer', undefined, async () => { git(dir, 'checkout', '-q', '-b', 'other'); });
  assert.equal(branched.headChanged, true); assert.equal(branched.reason, 'permission_violation_observed');
});

test('snapshot and violations use the worktree root when given a subdirectory (Review Focus 5)', async t => {
  const dir = await makeRepo(t), sub = path.join(dir, 'src');
  const rootSnap = await snapshotWorktree(dir), subSnap = await snapshotWorktree(sub);
  assert.deepEqual([...subSnap.entries], [...rootSnap.entries]); assert.equal(subSnap.head, rootSnap.head);
  await fs.writeFile(path.join(dir, 'docs/b.txt'), 'changed outside the subdirectory\n');
  const after = await snapshotWorktree(sub);
  const result = detectViolations({role: 'arc_reviewer', allowedPaths: undefined, before: subSnap, after});
  assert.deepEqual(result.changedPaths, ['docs/b.txt']);
});

test('snapshotWorktree handles deleted, renamed and space-containing paths without throwing', async t => {
  const dir = await makeRepo(t);
  await fs.rm(path.join(dir, 'docs/b.txt')); await fs.writeFile(path.join(dir, 'with space.txt'), 'x');
  git(dir, 'mv', 'src/a.txt', 'src/renamed.txt');
  const snap = await snapshotWorktree(dir);
  assert.ok(snap.entries.has('with space.txt'));
  assert.match(snap.entries.get('docs/b.txt'), /^ D:/);
  assert.ok([...snap.entries.keys()].some(k => k === 'src/renamed.txt'));
});

const CLAUDE_EXPECTED = {tools: ['Read'], permissionMode: 'default', model: 'haiku'};
const CODEX_EXPECTED = {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'read-only', approvalPolicy: 'never'};
const turn = (extra = {}) => ({model: 'gpt-6-luna', effort: 'low', sandboxMode: 'read-only', approvalPolicy: 'never', ...extra});
const codexContext = (extra = {}, turns = [turn(extra)]) => ({...turns.at(-1), delegationObserved: false, turns, ...extra});
const G3PASS = {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, G3: 'pass'}};

test('F-1 missing observed values are unverified, not mismatches', () => {
  const claude = evaluateClaudeInit({init: {kind: 'init', sessionId: 's', tools: ['Read'], permissionMode: 'default'}, expected: CLAUDE_EXPECTED});
  assert.equal(claude.reason, null); assert.equal(claude.claims.model.level, 'unverified');
  assert.equal(claude.claims.identity.level, 'runtime-observed'); assert.equal(claude.claims.permissions.level, 'runtime-observed');
  assert.equal(evaluateClaudeInit({init: {kind: 'init', sessionId: 's', tools: ['Read'], permissionMode: 'default', model: 'claude-sonnet-5'}, expected: CLAUDE_EXPECTED}).reason, 'model_effort_mismatch');
  for (const missing of [{effort: null}, {model: null}]) {
    const r = evaluateCodexContext({context: codexContext(missing), expected: CODEX_EXPECTED, policy: G3PASS});
    assert.equal(r.reason, null, JSON.stringify(missing));
    assert.equal(r.claims[Object.keys(missing)[0]].level, 'unverified');
  }
  assert.equal(evaluateCodexContext({context: codexContext({effort: 'high'}), expected: CODEX_EXPECTED, policy: G3PASS}).reason, 'model_effort_mismatch');
});

test('F-2 Codex permissions stay operator-attested at G3 pass or not (user config is never controlled; M3 supersedes the G3 lift)', () => {
  for (const [g3, level] of [['pass', 'operator-attested'], ['fail', 'operator-attested'], ['pending', 'operator-attested'], [undefined, 'operator-attested'], ['', 'operator-attested']]) {
    const r = evaluateCodexContext({context: codexContext(), expected: CODEX_EXPECTED, policy: {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, G3: g3}}});
    assert.equal(r.claims.permissions.level, level, String(g3));
  }
  const noDetect = evaluateCodexContext({context: codexContext({delegationObserved: true}), expected: CODEX_EXPECTED, policy: {...DEFAULT_POLICY, gates: {...DEFAULT_POLICY.gates, G3: 'pending'}}});
  assert.equal(noDetect.reason, null);
});

test('F-3 every turn_context must match the request', async t => {
  const wrong = evaluateCodexContext({context: codexContext({}, [turn({sandboxMode: 'workspace-write'}), turn()]), expected: CODEX_EXPECTED, policy: G3PASS});
  assert.equal(wrong.reason, 'permission_scope_mismatch'); assert.notEqual(wrong.claims.permissions.level, 'runtime-observed');
  assert.equal(evaluateCodexContext({context: codexContext({}, [turn(), turn({approvalPolicy: 'on-request'})]), expected: CODEX_EXPECTED, policy: G3PASS}).reason, 'permission_scope_mismatch');
  assert.equal(evaluateCodexContext({context: codexContext({}, [turn({model: 'other'}), turn()]), expected: CODEX_EXPECTED, policy: G3PASS}).reason, 'model_effort_mismatch');
  assert.equal(evaluateCodexContext({context: codexContext({}, [turn({effort: 'high'}), turn()]), expected: CODEX_EXPECTED, policy: G3PASS}).reason, 'model_effort_mismatch');
  const partial = evaluateCodexContext({context: codexContext({}, [turn({effort: null}), turn()]), expected: CODEX_EXPECTED, policy: G3PASS});
  assert.equal(partial.reason, null); assert.equal(partial.claims.effort.level, 'unverified');
  assert.equal(evaluateCodexContext({context: codexContext({}, [turn(), turn()]), expected: CODEX_EXPECTED, policy: G3PASS}).reason, null);
  const codexHome = await tempDir(t), id = 'aaaa1111-2222-3333-4444-555566667777', dir = path.join(codexHome, 'sessions/2026/11/10'); await fs.mkdir(dir, {recursive: true});
  const ctx = (sandbox, extra = {}) => JSON.stringify({type: 'turn_context', payload: {model: 'gpt-6-luna', effort: 'low', approval_policy: 'never', sandbox_policy: {type: sandbox}, ...extra}});
  await fs.writeFile(path.join(dir, `rollout-x-${id}.jsonl`), [ctx('workspace-write'), ctx('read-only')].join('\n') + '\n');
  const read = await readCodexTurnContext({codexHome, threadId: id, delegationNames: []});
  assert.deepEqual(read.turns.map(item => item.sandboxMode), ['workspace-write', 'read-only']);
  assert.equal(evaluateCodexContext({context: read, expected: CODEX_EXPECTED, policy: G3PASS}).reason, 'permission_scope_mismatch');
});

test('F-4 classifyFailure returns null for successful termination and scopes message input', () => {
  assert.equal(classifyFailure({exitCode: 0, signal: null, terminal: true, messages: ['I reviewed the authentication flow']}), null);
  assert.equal(classifyFailure({exitCode: 0, signal: null, terminal: true, terminalError: true, messages: ['401 unauthorized']}), 'auth_rejected');
  assert.equal(classifyFailure({exitCode: 0, signal: null, terminal: true, terminalError: true, messages: []}), 'execution_failed');
  assert.equal(classifyFailure({exitCode: 1, signal: null, terminal: true, messages: []}), 'execution_failed');
  assert.equal(classifyFailure({exitCode: 0, signal: null, terminal: false, messages: []}), 'invalid_output');
  assert.equal(classifyFailure({exitCode: 0, signal: 'SIGTERM', terminal: true, messages: []}), 'execution_failed');
});

test('F-5 rollout file must end with -<threadId>.jsonl and be unique', async t => {
  const codexHome = await tempDir(t), full = 'bbbb1111-2222-3333-4444-555566667777', dir = path.join(codexHome, 'sessions/2026/11/10'); await fs.mkdir(dir, {recursive: true});
  const line = JSON.stringify({type: 'turn_context', payload: {model: 'm', effort: 'low', approval_policy: 'never', sandbox_policy: {type: 'read-only'}}}) + '\n';
  await fs.writeFile(path.join(dir, `rollout-a-${full}.jsonl`), line);
  assert.ok(await readCodexTurnContext({codexHome, threadId: full, delegationNames: []}));
  assert.equal(await readCodexTurnContext({codexHome, threadId: 'bbbb1111', delegationNames: []}), null);
  assert.equal(await readCodexTurnContext({codexHome, threadId: '555566667777', delegationNames: []}), null);
  assert.equal(await readCodexTurnContext({codexHome, threadId: full.slice(0, -1), delegationNames: []}), null);
  await fs.mkdir(path.join(codexHome, 'sessions/2026/11/11'), {recursive: true});
  await fs.writeFile(path.join(codexHome, 'sessions/2026/11/11', `rollout-b-${full}.jsonl`), line);
  assert.equal(await readCodexTurnContext({codexHome, threadId: full, delegationNames: []}), null);
});

test('F-7 compressed .jsonl.zst rollouts are read like plain ones; corrupt, unsupported or ambiguous give null', async t => {
  const id = '01a1c596-43f9-77a0-b0bb-3cfcdd195652', plainHome = await tempDir(t), zstHome = await tempDir(t);
  const place = async (home, name, bytes) => { const dir = path.join(home, 'sessions/2026/11/10'); await fs.mkdir(dir, {recursive: true}); await fs.writeFile(path.join(dir, name), bytes); };
  const source = await fs.readFile(path.join(FIXTURES, 'codex-rollout.jsonl'));
  await place(plainHome, `rollout-x-${id}.jsonl`, source);
  await place(zstHome, `rollout-x-${id}.jsonl.zst`, zlib.zstdCompressSync(source));
  const plain = await readCodexTurnContext({codexHome: plainHome, threadId: id, delegationNames: CODEX_DELEGATION_CALL_NAMES});
  assert.ok(plain);
  assert.deepEqual(await readCodexTurnContext({codexHome: zstHome, threadId: id, delegationNames: CODEX_DELEGATION_CALL_NAMES}), plain);
  const spawnId = '01a1c595-429a-7d62-99b9-846844484cfd';
  await place(zstHome, `rollout-y-${spawnId}.jsonl.zst`, zlib.zstdCompressSync(await fs.readFile(path.join(FIXTURES, 'codex-rollout-spawn.jsonl'))));
  assert.equal((await readCodexTurnContext({codexHome: zstHome, threadId: spawnId, delegationNames: CODEX_DELEGATION_CALL_NAMES})).delegationObserved, true);
  // both forms present -> ambiguous
  await place(zstHome, `rollout-z-${id}.jsonl`, source);
  assert.equal(await readCodexTurnContext({codexHome: zstHome, threadId: id, delegationNames: []}), null);
  // corrupt
  const corrupt = await tempDir(t); await place(corrupt, `rollout-x-${id}.jsonl.zst`, Buffer.from('not zstd data'));
  assert.equal(await readCodexTurnContext({codexHome: corrupt, threadId: id, delegationNames: []}), null);
  // zstd unsupported (injected) and decompressed size over the cap
  assert.equal(await readCodexTurnContext({codexHome: zstHome, threadId: spawnId, delegationNames: [], zstdDecompress: null}), null);
  assert.equal(await readCodexTurnContext({codexHome: zstHome, threadId: spawnId, delegationNames: [], zstdDecompress: () => Buffer.alloc(64 * 1024 * 1024 + 1)}), null);
  assert.equal(await readCodexTurnContext({codexHome: zstHome, threadId: spawnId, delegationNames: [], zstdDecompress: () => { throw Error('boom'); }}), null);
  // plain files are unaffected by missing zstd support
  assert.ok(await readCodexTurnContext({codexHome: plainHome, threadId: id, delegationNames: [], zstdDecompress: null}));
});

test('profile mode expectation uses CODEX_PROFILE_SANDBOX_TYPE', () => {
  // Codex 0.170.0, 2026-11-24, MI-1
  assert.equal(dispatchPolicy.CODEX_PROFILE_SANDBOX_TYPE, 'workspace-write');
  const expected = {...CODEX_EXPECTED, sandboxMode: dispatchPolicy.CODEX_PROFILE_SANDBOX_TYPE};
  const matching = evaluateCodexContext({context: codexContext({sandboxMode: 'workspace-write'}), expected});
  assert.equal(matching.reason, null);
  assert.equal(matching.claims.permissions.level, 'operator-attested');
  const different = evaluateCodexContext({context: codexContext({sandboxMode: 'read-only'}), expected});
  assert.equal(different.reason, 'permission_scope_mismatch');
  assert.equal(different.claims.permissions.level, 'unverified');
});

test('null expected sandboxMode yields unverified permissions with note', () => {
  for (const context of [codexContext({sandboxMode: 'workspace-write'}), null]) {
    const outcome = evaluateCodexContext({context, expected: {...CODEX_EXPECTED, sandboxMode: null}});
    assert.equal(outcome.reason, null);
    assert.equal(outcome.claims.permissions.level, 'unverified');
    assert.match(outcome.claims.permissions.details, /codex-profile-sandbox-type-unrecorded/);
  }
});

test('Codex permissions claim never reaches runtime-observed even when G3 passes and every observed setting matches', () => {
  const expected = {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'read-only', approvalPolicy: 'never'};
  const context = {model: 'gpt-6-luna', effort: 'low', sandboxMode: 'read-only', approvalPolicy: 'never', delegationObserved: false};
  const ok = evaluateCodexContext({context, expected, policy: DEFAULT_POLICY});
  assert.equal(ok.claims.permissions.level, 'operator-attested');
  assert.match(ok.claims.permissions.details, /user-config-mcp-not-controlled/);
  const mismatch = evaluateCodexContext({context: {...context, sandboxMode: 'workspace-write'}, expected, policy: DEFAULT_POLICY});
  assert.equal(mismatch.claims.permissions.level, 'unverified');
});

test('matchModel accepts only catalog short aliases for the alias rule', () => {
  for (const alias of ['opus', 'sonnet', 'haiku', 'fable']) assert.equal(matchModel(alias, `claude-${alias}-5-5`), true, alias);
  assert.equal(matchModel('claude', 'claude-haiku-5-5'), false, 'a vendor prefix is not a catalog alias');
  assert.equal(matchModel('five', 'claude-haiku-5-five'), false);
  assert.equal(matchModel('gpt', 'gpt-6-luna'), false);
  assert.equal(matchModel('latest', 'claude-haiku-latest'), false);
});

test('the Claude catalog has no short names and the policy still verifies recorded aliases', async () => {
  const {CATALOG_MODEL_ALIASES} = await import('../../lib/runtime/role-dispatch-policy.mjs');
  const catalog = JSON.parse(await fs.readFile(new URL('../../lib/models/claude-models.json', import.meta.url), 'utf8'));
  const shortNames = [...new Set(catalog.pairs.map(pair => pair.model).filter(model => /^[a-z]+$/.test(model)))].sort();
  assert.deepEqual(shortNames, []);
  assert.deepEqual([...CATALOG_MODEL_ALIASES].sort(), ['fable', 'haiku', 'opus', 'sonnet']);
});

test('snapshotWorktree records refs and detectViolations rejects unchecked-out branch creation, deletion and movement for every role', async t => {
  const dir = await makeRepo(t);
  const gitHere = (...args) => git(dir, ...args);
  const check = async (role, allowedPaths, change) => {
    const before = await snapshotWorktree(dir);
    await change();
    return detectViolations({role, allowedPaths, before, after: await snapshotWorktree(dir)});
  };
  const snap = await snapshotWorktree(dir);
  assert.ok(Object.keys(snap.refs).some(name => name.startsWith('refs/heads/')));
  assert.deepEqual(await check('arc_reviewer', undefined, async () => {}), {reason: null, changedPaths: [], headChanged: false, refsChanged: false, controlChanged: [], toleratedRefs: [], toleratedControl: [], toleratedCommitPaths: [], attributedPaths: []});
  const branch = await check('arc_implementer', ['src/'], async () => gitHere('branch', 'side'));
  assert.equal(branch.refsChanged, true); assert.equal(branch.reason, 'permission_violation_observed'); assert.equal(branch.headChanged, false);
  const removed = await check('arc_tester', ['src/'], async () => gitHere('branch', '-D', 'side'));
  assert.equal(removed.refsChanged, true);
  gitHere('branch', 'mover');
  const moved = await check('arc_planner', undefined, async () => gitHere('branch', '-f', 'mover', 'HEAD'));
  assert.equal(moved.refsChanged, false, 'a ref set to the same object is unchanged');
  gitHere('commit', '-q', '--allow-empty', '-m', 'next');
  const forced = await check('arc_planner', undefined, async () => gitHere('branch', '-f', 'mover', 'HEAD'));
  assert.equal(forced.refsChanged, true);
});

async function makeLinkedRepo(t, linkedName = 'linked worktree') {
  const main = await makeRepo(t);
  git(main, 'branch', '-M', 'main');
  const linked = path.join(path.dirname(main), linkedName);
  git(main, 'worktree', 'add', '-b', 'other-wt', linked);
  return {main, linked};
}

async function observeRefChange(target, change) {
  const before = await snapshotWorktree(target);
  change();
  return detectViolations({role: 'arc_reviewer', before, after: await snapshotWorktree(target)});
}

function assertToleratedBranch(result, ref) {
  assert.equal(result.reason, null);
  assert.equal(result.refsChanged, false);
  assert.equal(result.headChanged, false);
  assert.deepEqual(result.toleratedRefs, [ref]);
}

test('snapshotWorktree identifies the real target root and the checked-out branch of each worktree', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const alias = path.join(path.dirname(main), 'linked-alias');
  await fs.symlink(linked, alias, 'dir');
  const snap = await snapshotWorktree(path.join(alias, 'src'));
  assert.equal(snap.worktreeRoot, linked);
  assert.deepEqual(snap.worktreeBranches, {[main]: 'refs/heads/main', [linked]: 'refs/heads/other-wt'});
});

async function withWorktreeListOverride(scenario, onWorktreeList, check) {
  const original = childProcess.execFile;
  const execute = promisify(original);
  // win32 runs the absolute PATH git (J83), POSIX the bare name; resolveGit gives both.
  const gitFile = resolveGit(process.env);
  let hits = 0;
  const override = {
    async [promisify.custom](file, args, options) {
      if (file === gitFile && args.includes('worktree') && args.includes('list')) {
        hits++;
        const stdout = onWorktreeList(args);
        if (stdout !== undefined) return {stdout};
      }
      return execute(file, args, options);
    }
  };
  childProcess.execFile = Object.assign((...args) => original(...args), override);
  syncBuiltinESMExports();
  try {
    const isolated = await import(`../../lib/runtime/role-observe.mjs?worktree-list=${scenario}`);
    await check(isolated.snapshotWorktree);
    assert.ok(hits > 0, 'the worktree list override was reached');
  } finally {
    childProcess.execFile = original;
    syncBuiltinESMExports();
  }
}

function unsupportedWorktreeListZ() {
  return Object.assign(new Error('git worktree list failed'), {code: 129, stderr: "error: unknown switch `z'\nusage: git worktree list [--porcelain]\n"});
}

test('snapshotWorktree tries -z before falling back to line-based porcelain', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const attempts = [];
  await withWorktreeListOverride('legacy-git', args => {
    attempts.push(args.includes('-z'));
    if (args.includes('-z')) throw unsupportedWorktreeListZ();
  }, async snapshot => {
    const snap = await snapshot(main);
    assert.deepEqual(snap.worktreeBranches, {[main]: 'refs/heads/main', [linked]: 'refs/heads/other-wt'});
    assert.deepEqual(attempts, [true, false]);
  });
});

test('snapshotWorktree returns null for an unknown NUL-delimited worktree attribute', {skip: process.platform === 'win32' && 'win32 cannot create a directory whose name contains a newline, so the worktree fixture cannot be built'}, async t => {
  const {main} = await makeLinkedRepo(t, 'linked\nunrecognized line');
  const raw = git(main, 'worktree', 'list', '--porcelain', '-z');
  await withWorktreeListOverride('unknown-attribute', () => raw.replace('branch refs/heads/main\0', 'branch refs/heads/main\0unknown\0'), async snapshot => {
    assert.equal((await snapshot(main)).worktreeBranches, null);
  });
});

test('snapshotWorktree preserves a newline path with a colliding directory name', {skip: process.platform === 'win32' && 'win32 cannot create a directory whose name contains a newline, so the worktree fixture cannot be built'}, async t => {
  const {main, linked} = await makeLinkedRepo(t, 'linked\nlocked for Tester');
  await fs.mkdir(path.join(path.dirname(main), 'linked'));
  const snap = await snapshotWorktree(main);
  assert.deepEqual(snap.worktreeBranches, {[main]: 'refs/heads/main', [linked]: 'refs/heads/other-wt'});
});

test('snapshotWorktree keeps the original prunable path and tolerates another worktree commit', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const missing = path.join(path.dirname(main), 'missing-wt');
  git(main, 'worktree', 'add', '-b', 'prunable-wt', missing);
  await fs.rm(missing, {recursive: true});
  assert.match(git(main, 'worktree', 'list', '--porcelain'), /^prunable /m);
  const snap = await snapshotWorktree(main);
  assert.deepEqual(snap.worktreeBranches, {[main]: 'refs/heads/main', [linked]: 'refs/heads/other-wt', [missing]: 'refs/heads/prunable-wt'});
  const result = await observeRefChange(main, () => git(linked, 'commit', '--allow-empty', '-m', 'other commit'));
  assertToleratedBranch(result, 'refs/heads/other-wt');
});

test('snapshotWorktree fallback rejects non-prunable paths that cannot resolve to a directory', {skip: process.platform === 'win32' && 'win32 cannot create a directory whose name contains a newline, so the worktree fixture cannot be built'}, async t => {
  const {main, linked} = await makeLinkedRepo(t, 'linked\nlocked for Tester');
  const truncated = path.join(path.dirname(linked), 'linked');
  await withWorktreeListOverride('legacy-invalid-path', args => {
    if (args.includes('-z')) throw unsupportedWorktreeListZ();
  }, async snapshot => {
    assert.equal((await snapshot(main)).worktreeBranches, null);
    await fs.writeFile(truncated, 'not a directory');
    assert.equal((await snapshot(main)).worktreeBranches, null);
  });
});

test('snapshotWorktree fallback keeps the original prunable path', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  await fs.rm(linked, {recursive: true});
  await withWorktreeListOverride('legacy-prunable', args => {
    if (args.includes('-z')) throw unsupportedWorktreeListZ();
  }, async snapshot => {
    assert.deepEqual((await snapshot(main)).worktreeBranches, {[main]: 'refs/heads/main', [linked]: 'refs/heads/other-wt'});
  });
});

for (const [code, stderr] of [[128, "error: unknown switch `z'"], [129, "error: unknown option `other'"], [129, 'error: worktree list failed']]) {
  test(`snapshotWorktree rejects without fallback on Git worktree list error ${code}: ${stderr}`, async t => {
    const dir = await makeRepo(t);
    const attempts = [];
    await withWorktreeListOverride(`failure-${code}-${encodeURIComponent(stderr)}`, args => {
      attempts.push(args.includes('-z'));
      throw Object.assign(new Error('worktree list failed'), {code, stderr});
    }, async snapshot => {
      await assert.rejects(snapshot(dir), {message: `Git observation failed: worktree (${code})`});
      assert.deepEqual(attempts, [true]);
    });
  });
}

test('detectViolations tolerates a linked worktree commit when main is the target', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const result = await observeRefChange(main, () => git(linked, 'commit', '--allow-empty', '-m', 'other commit'));
  assertToleratedBranch(result, 'refs/heads/other-wt');
});

test('detectViolations rejects moving the target main branch even with a tolerated linked worktree commit', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const result = await observeRefChange(main, () => {
    git(linked, 'commit', '--allow-empty', '-m', 'other commit');
    git(main, 'update-ref', 'refs/heads/main', 'other-wt');
  });
  assert.equal(result.reason, 'permission_violation_observed');
  assert.equal(result.refsChanged, true);
  assert.equal(result.headChanged, true);
  assert.deepEqual(result.toleratedRefs, ['refs/heads/other-wt']);
});

test('detectViolations rejects moving the original target branch despite a same-named tag', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  git(main, 'tag', 'main');
  const before = await snapshotWorktree(main);
  assert.equal(before.branch, 'heads/main');
  git(main, 'checkout', '--detach', 'HEAD');
  git(linked, 'switch', 'main');
  git(linked, 'commit', '--allow-empty', '-m', 'main commit');
  const after = await snapshotWorktree(main);
  const result = detectViolations({role: 'arc_reviewer', before, after});
  assert.equal(result.refsChanged, true);
  assert.deepEqual(result.toleratedRefs, []);
  assert.equal(before.branchRef, 'refs/heads/main');
  assert.equal(after.branchRef, null);
});

test('detectViolations tolerates a main worktree commit when a linked worktree is the target', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const result = await observeRefChange(linked, () => git(main, 'commit', '--allow-empty', '-m', 'main commit'));
  assertToleratedBranch(result, 'refs/heads/main');
});

test('detectViolations tolerates a branch created with a newly registered worktree', withDiagnostics(async (t, subject) => {
  const main = await makeRepo(t);
  const linked = path.join(path.dirname(main), 'new-linked');
  const before = await snapshotWorktree(main);
  const diagnosticSnapshot = ({worktreeRoot, branchRef, worktreeBranches, refs, entries}) =>
    ({worktreeRoot, branchRef, worktreeBranches, refs, entries: Object.fromEntries(entries)});
  subject.values = {before: diagnosticSnapshot(before)};
  git(main, 'worktree', 'add', '-b', 'new-wt', linked);
  const after = await snapshotWorktree(main);
  const result = detectViolations({role: 'arc_reviewer', before, after});
  Object.assign(subject.values, {after: diagnosticSnapshot(after), result});
  assertToleratedBranch(result, 'refs/heads/new-wt');
}));

const fsError = code => Object.assign(new Error(`Injected ${code}`), {code});

for (const [lookup, code] of [[1, 'EPERM'], [2, 'EPERM'], [3, 'EPERM'], [4, 'EPERM'], [5, 'EPERM'], [2, 'ENOENT']]) {
  test(`detectViolations tolerates a new worktree after lookup ${lookup} fails once with ${code}`, async t => {
    const main = await makeRepo(t);
    const base = path.dirname(main);
    const linked = path.join(base, 'new-linked');
    const alias = path.join(await tempDir(t), 'alias');
    await fs.symlink(base, alias, 'junction');
    const realpath = fs.realpath;
    let calls = 0, injected = false;
    t.mock.method(fs, 'realpath', async (filename, ...args) => {
      if (++calls === lookup) {
        injected = true;
        throw fsError(code);
      }
      const resolved = await realpath(filename, ...args);
      return path.join(alias, path.relative(base, resolved));
    });
    const result = await observeRefChange(main, () => git(main, 'worktree', 'add', '-b', 'new-wt', linked));
    assert.ok(injected, 'the requested lookup failed');
    assertToleratedBranch(result, 'refs/heads/new-wt');
  });
}

test('detectViolations rejects another worktree commit after lasting EPERM resolving its path', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const before = await snapshotWorktree(main);
  git(linked, 'commit', '--allow-empty', '-m', 'other commit');
  const realpath = fs.realpath;
  let attempts = 0;
  t.mock.method(fs, 'realpath', async (filename, ...args) => {
    if (path.normalize(filename) === linked) { attempts++; throw fsError('EPERM'); }
    return realpath(filename, ...args);
  });
  const after = await snapshotWorktree(main);
  const result = detectViolations({role: 'arc_reviewer', before, after});
  assert.equal(after.worktreeBranches, null);
  assert.equal(result.reason, 'permission_violation_observed');
  assert.equal(result.refsChanged, true);
  assert.equal(attempts, 4);
});

test('detectViolations rejects branch creation after lasting EPERM resolving the target root', async t => {
  const main = await makeRepo(t);
  const before = await snapshotWorktree(main);
  git(main, 'branch', 'side');
  const realpath = fs.realpath;
  let attempts = 0;
  t.mock.method(fs, 'realpath', async (filename, ...args) => {
    if (path.normalize(filename) === main) { attempts++; throw fsError('EPERM'); }
    return realpath(filename, ...args);
  });
  const after = await snapshotWorktree(main);
  const result = detectViolations({role: 'arc_reviewer', before, after});
  assert.equal(after.worktreeRoot, main);
  assert.equal(result.reason, 'permission_violation_observed');
  assert.equal(result.refsChanged, true);
  assert.equal(attempts, 8, 'four root lookups and four listed target lookups');
});

test('detectViolations tolerates another commit with a locked worktree missing from disk', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const missing = path.join(path.dirname(main), 'missing');
  git(main, 'worktree', 'add', '--lock', '-b', 'missing-wt', missing);
  await fs.rm(missing, {recursive: true});
  const before = await snapshotWorktree(main);
  assert.equal(before.worktreeBranches[missing], 'refs/heads/missing-wt');
  git(linked, 'commit', '--allow-empty', '-m', 'other commit');
  const after = await snapshotWorktree(main);
  assert.equal(after.worktreeBranches[missing], 'refs/heads/missing-wt');
  assertToleratedBranch(detectViolations({role: 'arc_reviewer', before, after}), 'refs/heads/other-wt');
});

function failedRead() {
  return Readable.from((async function* () {
    yield Buffer.from('partial read');
    throw fsError('EPERM');
  })());
}

for (const [failure, changed, violation] of [
  ['one stream error', false, false],
  ['one lstat EPERM', false, false],
  ['lasting stream errors', false, true],
  ['one stream error', true, true],
]) {
  test(`snapshotWorktree compares ${changed ? 'changed' : 'unchanged'} dirty content after ${failure}`, async t => {
    const main = await makeRepo(t);
    const dirty = path.join(main, 'dirty.txt');
    const before = await snapshotWorktree(main);
    if (changed) await fs.writeFile(dirty, 'different dirty content\n');
    const {lstat} = fs;
    const {createReadStream} = nodeFs;
    let injected = 0, stats = 0;
    t.mock.method(fs, 'lstat', async (filename, ...args) => {
      if (filename === dirty) {
        stats++;
        if (failure === 'one lstat EPERM' && injected === 0) { injected++; throw fsError('EPERM'); }
      }
      return lstat(filename, ...args);
    });
    t.mock.method(nodeFs, 'createReadStream', (filename, ...args) => {
      if (filename === dirty && (failure === 'lasting stream errors' || (failure === 'one stream error' && injected === 0))) {
        injected++;
        return failedRead();
      }
      return createReadStream(filename, ...args);
    });
    const after = await snapshotWorktree(main);
    const result = detectViolations({role: 'arc_reviewer', before, after});
    assert.ok(injected > 0);
    assert.deepEqual(result.changedPaths, violation ? ['dirty.txt'] : []);
    assert.equal(result.reason, violation ? 'permission_violation_observed' : null);
    assert.equal(stats, failure === 'lasting stream errors' ? 4 : 2);
  });
}

test('snapshotWorktree spends the file retry budget only once per snapshot', async t => {
  const main = await makeRepo(t);
  await fs.writeFile(path.join(main, 'third.txt'), 'third\n');
  const attempts = new Map();
  t.mock.method(nodeFs, 'createReadStream', filename => {
    const name = path.basename(filename);
    attempts.set(name, (attempts.get(name) ?? 0) + 1);
    return failedRead();
  });
  for (let i = 0; i < 2; i++) {
    attempts.clear();
    const snapshot = await snapshotWorktree(main);
    assert.deepEqual([...snapshot.entries.keys()].sort(), ['dirty.txt', 'third.txt', 'untracked-before.txt']);
    assert.deepEqual([...attempts.values()].sort(), [1, 1, 4]);
  }
});

test('detectViolations tolerates deleting the branch of a removed worktree', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  const result = await observeRefChange(main, () => {
    git(main, 'worktree', 'remove', linked);
    git(main, 'branch', '-D', 'other-wt');
  });
  assertToleratedBranch(result, 'refs/heads/other-wt');
});

test('detectViolations tolerates a main worktree commit when the linked target is detached', async t => {
  const {main, linked} = await makeLinkedRepo(t);
  git(linked, 'checkout', '--detach');
  const result = await observeRefChange(linked, () => git(main, 'commit', '--allow-empty', '-m', 'main commit'));
  assertToleratedBranch(result, 'refs/heads/main');
});

for (const [label, worktreeBranches] of [
  ['ambiguous', null],
  ['missing', undefined],
  ['missing the target root', {'/other': 'refs/heads/other-wt'}],
]) {
  test(`detectViolations rejects a branch change if either worktree list is ${label}`, () => {
    const ref = 'refs/heads/other-wt';
    const before = {head: 'a', branch: 'main', branchRef: 'refs/heads/main', refs: {[ref]: 'a'}, entries: new Map(), worktreeRoot: '/target',
      worktreeBranches: {'/target': 'refs/heads/main', '/other': ref}};
    const after = {...before, refs: {[ref]: 'b'}};
    for (const snapshots of [{before: {...before, worktreeBranches}, after}, {before, after: {...after, worktreeBranches}}]) {
      const result = detectViolations({role: 'arc_reviewer', ...snapshots});
      assert.equal(result.reason, 'permission_violation_observed');
      assert.equal(result.refsChanged, true);
      assert.deepEqual(result.toleratedRefs, []);
    }
  });
}

test('detectViolations rejects a branch change if either snapshot lacks a full target branch ref', () => {
  const ref = 'refs/heads/other-wt';
  const branchRef = 'refs/heads/main';
  const before = {head: 'a', branch: 'main', refs: {[ref]: 'a'}, entries: new Map(), worktreeRoot: '/target',
    worktreeBranches: {'/target': branchRef, '/other': ref}};
  const after = {...before, refs: {[ref]: 'b'}};
  for (const snapshots of [{before, after: {...after, branchRef}}, {before: {...before, branchRef}, after}]) {
    const result = detectViolations({role: 'arc_reviewer', ...snapshots});
    assert.equal(result.refsChanged, true);
    assert.deepEqual(result.toleratedRefs, []);
  }
});

for (const [action, setupArgs, args] of [
  ['creation', null, ['HEAD']],
  ['movement', ['HEAD^'], ['HEAD']],
  ['deletion', ['HEAD'], []],
]) {
  test(`detectViolations tolerates remote-tracking ref ${action}`, async t => {
    const dir = await makeRepo(t);
    const ref = 'refs/remotes/origin/main';
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'next');
    if (setupArgs) git(dir, 'update-ref', ref, ...setupArgs);
    const before = await snapshotWorktree(dir);
    if (action === 'deletion') git(dir, 'update-ref', '-d', ref);
    else git(dir, 'update-ref', ref, ...args);
    const result = detectViolations({role: 'arc_reviewer', before, after: await snapshotWorktree(dir)});
    assert.equal(result.reason, null);
    assert.equal(result.refsChanged, false);
    assert.deepEqual(result.toleratedRefs, [ref]);
  });
}

test('detectViolations tolerates a new tag', async t => {
  const dir = await makeRepo(t);
  const before = await snapshotWorktree(dir);
  git(dir, 'tag', 'v1');
  const result = detectViolations({role: 'arc_implementer', allowedPaths: ['src/'], before, after: await snapshotWorktree(dir)});
  assert.equal(result.reason, null);
  assert.equal(result.refsChanged, false);
  assert.deepEqual(result.toleratedRefs, ['refs/tags/v1']);
});

for (const [action, args] of [['movement', ['tag', '-f', 'v1']], ['deletion', ['tag', '-d', 'v1']]]) {
  test(`detectViolations rejects existing tag ${action}`, async t => {
    const dir = await makeRepo(t);
    git(dir, 'tag', 'v1');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'next');
    const before = await snapshotWorktree(dir);
    git(dir, ...args);
    const result = detectViolations({role: 'arc_reviewer', before, after: await snapshotWorktree(dir)});
    assert.equal(result.reason, 'permission_violation_observed');
    assert.equal(result.refsChanged, true);
  });
}

for (const [label, args] of [
  ['branch', ['branch', 'side']],
  ['notes', ['notes', 'add', '-m', 'note']],
  ['stash', ['update-ref', 'refs/stash', 'HEAD']],
  ['existing tag movement', ['tag', '-f', 'v1']],
]) {
  test(`detectViolations rejects ${label} changes alongside a tolerated ref`, async t => {
    const dir = await makeRepo(t);
    git(dir, 'tag', 'v1');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'next');
    const before = await snapshotWorktree(dir);
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, ...args);
    const result = detectViolations({role: 'arc_reviewer', before, after: await snapshotWorktree(dir)});
    assert.equal(result.reason, 'permission_violation_observed');
    assert.equal(result.refsChanged, true);
    assert.deepEqual(result.toleratedRefs, ['refs/remotes/origin/main']);
  });
}

async function detectHeadAdvance(dir, change, role = 'arc_implementer', allowedPaths) {
  const before = await snapshotWorktree(dir);
  await change();
  const after = await snapshotWorktree(dir);
  const headAdvance = await roleObserve.observeHeadAdvance(dir, before, after, role, allowedPaths);
  return {headAdvance, ...detectViolations({role, allowedPaths, before, after, headAdvance})};
}

function assertRejectedAdvance(result, why, changedPaths = []) {
  assert.equal(result.reason, 'permission_violation_observed');
  assert.equal(result.headChanged, true);
  assert.equal(result.headAdvance.why, why);
  assert.equal(result.headAdvance.state, 'rejected');
  assert.deepEqual(result.toleratedCommitPaths, []);
  assert.deepEqual(result.changedPaths, changedPaths);
}

const commitAllTracked = dir => git(dir, 'commit', '-qam', 'tracked changes');
const emptyCommit = dir => git(dir, 'commit', '-q', '--allow-empty', '-m', 'empty');

test('T3 Git log NUL framing and merge-base exit statuses', async t => {
  const dir = await makeRepo(t);
  const before = git(dir, 'rev-parse', 'HEAD').trim();
  await fs.writeFile(path.join(dir, 'src/a.txt'), 'changed');
  git(dir, 'commit', '-qm', 'update source', '--', 'src/a.txt');
  git(dir, 'mv', 'src/a.txt', 'src/b.txt');
  git(dir, 'commit', '-qm', 'rename source');
  const after = git(dir, 'rev-parse', 'HEAD').trim();
  const raw = git(dir, 'log', '--no-renames', '--name-only', '-z', '--format=', `${before}..${after}`);
  assert.deepEqual(raw.split('\0').map(token => token.replace(/^\n/, '')).filter(Boolean),
    ['src/a.txt', 'src/b.txt', 'src/a.txt']);
  const ancestry = (from, to) => spawnSync('git', ['--no-optional-locks', 'merge-base', '--is-ancestor', from, to], {cwd: dir}).status;
  assert.equal(ancestry(before, after), 0);
  assert.equal(ancestry(after, before), 1);
  assert.equal(ancestry('no-such-object', after), 128);
});

test('T3 accepts an in-scope commit on a branch with a same-named tag', withDiagnostics(async (t, subject) => {
  const dir = await makeRepo(t);
  subject.repo = dir;
  const branch = (await snapshotWorktree(dir)).branch;
  git(dir, 'tag', branch);
  const result = await detectHeadAdvance(dir, async () => {
    await fs.writeFile(path.join(dir, 'src/a.txt'), 'changed');
    git(dir, 'commit', '-qm', 'update source', '--', 'src/a.txt');
  }, 'arc_implementer', ['src/']);
  subject.values = result;
  assertToleratedBranch(result, `refs/heads/${branch}`);
  assert.deepEqual(result.toleratedCommitPaths, ['src/a.txt']);
  assert.equal(result.headAdvance.commits, 1);
}));

for (const revert of [false, true]) {
  test(`T3 reports committed out-of-scope paths once (revert: ${revert})`, async t => {
    const dir = await makeRepo(t);
    const result = await detectHeadAdvance(dir, async () => {
      await fs.writeFile(path.join(dir, 'src/a.txt'), 'changed');
      await fs.writeFile(path.join(dir, 'docs/b.txt'), 'changed');
      git(dir, 'commit', '-qm', 'update source and docs', '--', 'src/a.txt', 'docs/b.txt');
      if (revert) git(dir, 'revert', '--no-edit', 'HEAD');
    }, 'arc_implementer', ['src/']);
    assertRejectedAdvance(result, 'out_of_scope', ['docs/b.txt']);
    assert.equal(result.refsChanged, true);
  });
}

for (const [operation, dest, paths] of [
  ['rename', 'src/b.txt', ['src/a.txt', 'src/b.txt']],
  ['rename', 'docs/a.txt', ['docs/a.txt']],
  ['delete', null, ['src/a.txt']],
]) {
  test(`T3 includes both rename paths and deletions: ${operation} ${dest ?? 'src/a.txt'}`, async t => {
    const dir = await makeRepo(t);
    const ref = (await snapshotWorktree(dir)).branchRef;
    const result = await detectHeadAdvance(dir, () => {
      if (dest) git(dir, 'mv', 'src/a.txt', dest);
      else git(dir, 'rm', 'src/a.txt');
      git(dir, 'commit', '-qm', operation);
    }, 'arc_implementer', ['src/']);
    if (dest === 'docs/a.txt') assertRejectedAdvance(result, 'out_of_scope', paths);
    else {
      assertToleratedBranch(result, ref);
      assert.deepEqual(result.toleratedCommitPaths, paths);
    }
  });
}

const mergeAdvance = dir => {
  git(dir, 'checkout', '-qb', 'topic');
  emptyCommit(dir);
  git(dir, 'checkout', '-q', '-');
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge topic', 'topic');
};
const amendAdvance = dir => git(dir, 'commit', '-q', '--amend', '-m', 'rewritten');

test('T3 tolerates a newly created same-named tag and an in-scope fast-forward', async t => {
  const dir = await makeRepo(t);
  git(dir, 'branch', '-M', 'main');
  const result = await detectHeadAdvance(dir, async () => {
    git(dir, 'tag', 'main');
    await fs.writeFile(path.join(dir, 'src/a.txt'), 'changed');
    git(dir, 'commit', '-qm', 'update source', '--', 'src/a.txt');
  }, 'arc_implementer', ['src/']);
  assert.equal(result.headChanged, false);
  assert.equal(result.refsChanged, false);
  assert.equal(result.reason, null);
  assert.deepEqual(result.toleratedRefs, ['refs/heads/main', 'refs/tags/main']);
  assert.deepEqual(result.toleratedCommitPaths, ['src/a.txt']);
});

test('T3 tolerates a newly created same-named tag and rejects an amend', async t => {
  const dir = await makeRepo(t);
  git(dir, 'branch', '-M', 'main');
  const result = await detectHeadAdvance(dir, () => {
    git(dir, 'tag', 'main');
    amendAdvance(dir);
  }, 'arc_implementer', ['src/']);
  assertRejectedAdvance(result, 'not_fast_forward');
  assert.equal(result.refsChanged, true);
  assert.deepEqual(result.toleratedRefs, ['refs/tags/main']);
});

test('T3 rejects a real branch switch even when HEAD stays on the same commit', async t => {
  const dir = await makeRepo(t);
  const before = await snapshotWorktree(dir);
  const result = await detectHeadAdvance(dir, async () => {
    git(dir, 'checkout', '-qb', 'new-branch');
    const after = await snapshotWorktree(dir);
    assert.equal(after.head, before.head);
    assert.notEqual(after.branchRef, before.branchRef);
  }, 'arc_implementer', ['src/']);
  assertRejectedAdvance(result, 'branch_switched');
});

for (const [name, why, change] of [
  ['merge', 'merge_commit', mergeAdvance],
  ['amend', 'not_fast_forward', amendAdvance],
  ['reset', 'not_fast_forward', dir => git(dir, 'reset', '--hard', 'HEAD~1')],
  ['101 commits', 'too_many_commits', dir => { for (let i = 0; i < 101; i++) emptyCommit(dir); }],
  ['detached commit', 'detached', emptyCommit],
  ['unborn first commit', 'unborn', emptyCommit],
]) {
  test(`T3 rejects ${name}`, async t => {
    const dir = name === 'unborn first commit' ? await tempDir(t) : await makeRepo(t);
    if (name === 'reset') {
      git(dir, 'restore', 'dirty.txt');
      emptyCommit(dir);
    }
    if (name === 'detached commit') git(dir, 'checkout', '-q', '--detach');
    if (name === 'unborn first commit') {
      git(dir, 'init', '-q');
      git(dir, 'config', 'user.email', 't@example.com');
      git(dir, 'config', 'user.name', 't');
    }
    const result = await detectHeadAdvance(dir, () => change(dir), 'arc_implementer', ['src/']);
    assertRejectedAdvance(result, why);
  });
}

for (const [role, allowedPaths] of [
  ['arc_reviewer', []], ['arc_tester', []], ['arc_tester', undefined],
]) {
  for (const [name, change, why] of [
    ['new file', async dir => {
      await fs.writeFile(path.join(dir, 'docs/new.txt'), 'new');
      git(dir, 'add', 'docs/new.txt');
      git(dir, 'commit', '-qm', 'add docs');
    }],
    ['amend', amendAdvance, 'not_fast_forward'],
    ['merge', mergeAdvance, 'merge_commit'],
  ]) {
    test(`T3 ${role} with ${JSON.stringify(allowedPaths)} observes ${name}`, async t => {
      const dir = await makeRepo(t);
      const ref = (await snapshotWorktree(dir)).branchRef;
      const result = await detectHeadAdvance(dir, () => change(dir), role, allowedPaths);
      if (why) assertRejectedAdvance(result, why);
      else {
        assertToleratedBranch(result, ref);
        assert.deepEqual(result.toleratedCommitPaths, ['docs/new.txt']);
      }
    });
  }
}

test('T3 deduplicates committed paths already detected by status', async t => {
  const dir = await makeRepo(t);
  const result = await detectHeadAdvance(dir, () => commitAllTracked(dir), 'arc_implementer', ['src/']);
  assertRejectedAdvance(result, 'out_of_scope', ['dirty.txt']);
});

test('T3 rejects changed HEAD with failed or missing advance evidence', () => {
  const ref = 'refs/heads/main';
  const snapshot = head => ({head, branch: 'main', branchRef: ref, refs: {[ref]: head}, entries: new Map()});
  for (const headAdvance of [{state: 'rejected', why: 'git_failed'}, undefined]) {
    const result = detectViolations({role: 'arc_implementer', before: snapshot('a'), after: snapshot('b'), headAdvance});
    assert.equal(result.reason, 'permission_violation_observed');
    assert.equal(result.headChanged, true);
    assert.equal(result.refsChanged, true);
    assert.deepEqual(result.toleratedCommitPaths, []);
  }
});

test('T3 N1 accepts a fast-forward of exactly 100 commits', async t => {
  const dir = await makeRepo(t);
  const ref = (await snapshotWorktree(dir)).branchRef;
  const result = await detectHeadAdvance(dir, () => {
    for (let i = 0; i < 100; i++) emptyCommit(dir);
  }, 'arc_implementer', ['src/']);
  assert.deepEqual(result.headAdvance, {state: 'advance', branch: ref, commits: 100, paths: []});
  assertToleratedBranch(result, ref);
});

test('T3 N1 accepts a fast-forward touching exactly 10,000 paths', async t => {
  const dir = await makeRepo(t);
  const before = await snapshotWorktree(dir);
  const blob = git(dir, 'rev-parse', 'HEAD:src/a.txt').trim();
  const paths = Array.from({length: 10000}, (_, i) => `src/path-${String(i).padStart(4, '0')}`);
  const index = spawnSync('git', ['--no-optional-locks', 'update-index', '--index-info'], {
    cwd: dir, encoding: 'utf8',
    input: paths.map(file => `100644 ${blob}\t${file}\n`).join(''),
  });
  assert.equal(index.status, 0, index.stderr);
  git(dir, 'commit', '-qm', 'touch 10,000 paths');
  const head = git(dir, 'rev-parse', 'HEAD').trim();
  const after = {...before, head, refs: {...before.refs, [before.branchRef]: head}};
  const role = 'arc_implementer', allowedPaths = ['src/'];
  const headAdvance = await roleObserve.observeHeadAdvance(dir, before, after, role, allowedPaths);
  assert.deepEqual(headAdvance, {state: 'advance', branch: before.branchRef, commits: 1, paths});
  const result = detectViolations({role, allowedPaths, before, after, headAdvance});
  assertToleratedBranch(result, before.branchRef);
  assert.deepEqual(result.toleratedCommitPaths, paths);
});

const targetRef = 'refs/heads/main';
const syntheticBranchSnapshot = (head, refHead = head) =>
  ({head, branch: 'main', branchRef: targetRef, refs: {[targetRef]: refHead}, entries: new Map()});
const syntheticAdvance = {state: 'advance', branch: targetRef, commits: 1, paths: ['src/a.txt']};

for (const [label, after, headAdvance] of [
  ['a different branch', syntheticBranchSnapshot('b'), {...syntheticAdvance, branch: 'refs/heads/other'}],
  ['a ref that disagrees with HEAD', syntheticBranchSnapshot('b', 'c'), syntheticAdvance],
  ['non-array paths', syntheticBranchSnapshot('b'), {...syntheticAdvance, paths: {}}],
]) {
  test(`T3 N2 rejects synthetic advance evidence with ${label}`, () => {
    const result = detectViolations({role: 'arc_implementer', before: syntheticBranchSnapshot('a'), after, headAdvance});
    assert.equal(result.reason, 'permission_violation_observed');
    assert.equal(result.headChanged, true);
    assert.equal(result.refsChanged, true);
    assert.deepEqual(result.toleratedRefs, []);
    assert.deepEqual(result.toleratedCommitPaths, []);
  });
}

test('T3 N2 ignores synthetic advance evidence when HEAD and refs are unchanged', () => {
  const before = syntheticBranchSnapshot('a');
  const after = syntheticBranchSnapshot('a');
  const result = detectViolations({role: 'arc_implementer', before, after, headAdvance: syntheticAdvance});
  assert.equal(result.reason, null);
  assert.equal(result.headChanged, false);
  assert.equal(result.refsChanged, false);
  assert.deepEqual(result.toleratedCommitPaths, []);
  assert.equal(roleObserve.toleratedRecord(result), null);
});

test('T3 enforces the 10,000-path limit even for Reviewer', async t => {
  const dir = await makeRepo(t);
  const before = await snapshotWorktree(dir);
  const gitBlob = git(dir, 'rev-parse', 'HEAD:src/a.txt').trim();
  const gitIndex = spawnSync('git', ['--no-optional-locks', 'update-index', '--index-info'], {
    cwd: dir, encoding: 'utf8',
    input: Array.from({length: 10001}, (_, i) => `100644 ${gitBlob}	src/path-${i}\n`).join(''),
  });
  assert.equal(gitIndex.status, 0, gitIndex.stderr);
  git(dir, 'commit', '-qm', 'many paths');
  const after = {...before, head: git(dir, 'rev-parse', 'HEAD').trim()};
  after.refs = {...before.refs, [before.branchRef]: after.head};
  for (const role of ['arc_reviewer', 'arc_implementer']) {
    const allowedPaths = ['src/'];
    const headAdvance = await roleObserve.observeHeadAdvance(dir, before, after, role, allowedPaths);
    assertRejectedAdvance({headAdvance, ...detectViolations({role, allowedPaths, before, after, headAdvance})}, 'too_many_paths');
  }
});

test('T3 toleratedRecord includes committed paths and truncates at 100', () => {
  const paths = Array.from({length: 100}, (_, i) => `src/${String(i).padStart(3, '0')}`);
  assert.deepEqual(roleObserve.toleratedRecord({toleratedCommitPaths: paths}), {commitPaths: paths});
  assert.deepEqual(roleObserve.toleratedRecord({toleratedCommitPaths: ['src/100', ...paths]}),
    {commitPaths: paths, truncated: true});
});

test('toleratedRecord returns null for empty lists', () => {
  assert.equal(roleObserve.toleratedRecord({toleratedRefs: [], toleratedControl: []}), null);
});

test('toleratedRecord omits empty keys and sorts ref names', () => {
  assert.deepEqual(roleObserve.toleratedRecord({toleratedRefs: ['refs/tags/z', 'refs/tags/a'], toleratedControl: []}),
    {refs: ['refs/tags/a', 'refs/tags/z']});
});

test('toleratedRecord keeps 100 sorted names per list and marks truncation', () => {
  const refs = Array.from({length: 100}, (_, index) => `refs/tags/v${String(index).padStart(3, '0')}`);
  const control = Array.from({length: 100}, (_, index) => `git:info/${String(index).padStart(3, '0')}`);
  assert.deepEqual(roleObserve.toleratedRecord({toleratedRefs: refs, toleratedControl: control}), {refs, control});
  assert.deepEqual(roleObserve.toleratedRecord({toleratedRefs: ['refs/tags/v100', ...refs], toleratedControl: control}),
    {refs, control, truncated: true});
  assert.deepEqual(roleObserve.toleratedRecord({toleratedRefs: refs, toleratedControl: ['git:info/100', ...control]}),
    {refs, control, truncated: true});
});

const controlTarget = dir => ({gitCommonDir: path.join(dir, '.git'), gitDir: path.join(dir, '.git'), worktree: dir});
const controlChange = async (target, change, {role = 'arc_implementer', allowedPaths = ['src/a.js']} = {}) => {
  const snapshot = async () => ({
    ...await snapshotWorktree(target.worktree),
    control: await snapshotControlFiles(target),
  });
  const before = await snapshot();
  await change();
  return detectViolations({role, allowedPaths, before, after: await snapshot()});
};
const assertControlViolation = (result, label) => {
  assert.deepEqual(result.controlChanged, [label]);
  assert.equal(result.reason, 'permission_violation_observed');
};

test('detectViolations tolerates git:info/refs generated by update-server-info', async t => {
  const dir = await makeRepo(t);
  const result = await controlChange(controlTarget(dir), () => git(dir, 'update-server-info'));
  assert.equal(result.reason, null);
  assert.deepEqual(result.controlChanged, []);
  assert.deepEqual(result.toleratedControl, ['git:info/refs']);
});

test('detectViolations rejects git:info/exclude alongside a tolerated info/refs change', async t => {
  const dir = await makeRepo(t);
  const result = await controlChange(controlTarget(dir), async () => {
    git(dir, 'update-server-info');
    await fs.appendFile(path.join(dir, '.git/info/exclude'), '\nignored-by-role\n');
  });
  assert.equal(result.reason, 'permission_violation_observed');
  assert.deepEqual(result.controlChanged, ['git:info/exclude']);
  assert.deepEqual(result.toleratedControl, ['git:info/refs']);
});

test('control snapshot labels hook add, modify and delete; config; info/exclude; config.worktree', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  git(dir, 'config', 'extensions.worktreeConfig', 'true');
  const hook = path.join(target.gitCommonDir, 'hooks/pre-commit');
  for (const change of [() => fs.writeFile(hook, 'first'), () => fs.writeFile(hook, 'second'), () => fs.unlink(hook)]) {
    assertControlViolation(await controlChange(target, change), 'git:hooks/pre-commit');
  }
  assertControlViolation(await controlChange(target, () => git(dir, 'config', 'core.filemode', 'false')), 'git:config');
  assertControlViolation(await controlChange(target, () => fs.appendFile(path.join(target.gitCommonDir, 'info/exclude'), '\nignored.txt\n')), 'git:info/exclude');
  assertControlViolation(await controlChange(target, () => git(dir, 'config', '--worktree', 'core.filemode', 'true')), 'git:config.worktree');
});

test('git-ignored .claude/settings.local.json creation is a control violation with no changedPaths', async t => {
  const dir = await makeRepo(t);
  await fs.writeFile(path.join(dir, '.gitignore'), '.claude/settings.local.json\n');
  await fs.mkdir(path.join(dir, '.claude'));
  const result = await controlChange(controlTarget(dir), () => fs.writeFile(path.join(dir, '.claude/settings.local.json'), '{}'));
  assert.deepEqual(result.changedPaths, []);
  assertControlViolation(result, 'worktree:.claude/settings.local.json');
});

test('.codex/config.toml creation is labelled worktree:.codex/config.toml', async t => {
  const dir = await makeRepo(t);
  await fs.mkdir(path.join(dir, '.codex'));
  const result = await controlChange(controlTarget(dir), () => fs.writeFile(path.join(dir, '.codex/config.toml'), 'model = "a"\n'));
  assertControlViolation(result, 'worktree:.codex/config.toml');
});

test('extra entries are compared under their label', async t => {
  const dir = await makeRepo(t), home = await tempDir(t);
  const config = path.join(home, 'config.toml'), entry = {label: 'grok-home:config.toml', path: config};
  await fs.writeFile(config, 'first');
  const target = {...controlTarget(dir), extra: [entry]};
  assertControlViolation(await controlChange(target, () => fs.writeFile(config, 'second')), 'grok-home:config.toml');
  const projected = {...target, extra: [{...entry, project: () => 'same'}]};
  const result = await controlChange(projected, async () => {
    await fs.writeFile(path.join(home, 'new.toml'), 'third');
    await fs.rename(path.join(home, 'new.toml'), config);
  });
  assert.deepEqual(result.controlChanged, []);
  assert.equal(result.reason, null);
});

test('extra entry whose parent directory is a symlink is recorded without reading through it', async t => {
  const dir = await makeRepo(t), home = await tempDir(t), outside = await tempDir(t);
  const parent = path.join(home, '.grok'), config = path.join(parent, 'config.toml');
  const label = 'grok-home:config.toml', bytes = 'permission_mode = "ask"\n';
  await fs.mkdir(parent);
  await fs.writeFile(config, bytes);
  await fs.writeFile(path.join(outside, 'config.toml'), bytes);
  const target = {...controlTarget(dir), extra: [{label, path: config, project: grokConfigSecurityProjection}]};
  const before = await snapshotControlFiles(target);
  await fs.rename(parent, path.join(home, 'original'));
  await fs.symlink(outside, parent);
  const after = await snapshotControlFiles(target);

  assert.match(before.get(label), /^[a-f0-9]{64}$/);
  assert.equal(after.get(label), `parent-symlink:${outside}`);
  const worktree = {entries: new Map()};
  assertControlViolation(detectViolations({
    role: 'arc_implementer', before: {...worktree, control: before}, after: {...worktree, control: after},
  }), label);
});

test('extra entry records a non-directory parent', async t => {
  const dir = await makeRepo(t), home = await tempDir(t);
  const parent = path.join(home, '.grok'), label = 'grok-home:config.toml';
  await fs.writeFile(parent, 'not a directory');
  const states = await snapshotControlFiles({
    ...controlTarget(dir), extra: [{label, path: path.join(parent, 'config.toml')}],
  });
  assert.equal(states.get(label), 'parent-not-directory');
});

test('extra entry records a parent replacement after reading', async t => {
  const dir = await makeRepo(t), home = await tempDir(t);
  const parent = path.join(home, '.grok'), replacement = path.join(home, 'replacement');
  const config = path.join(parent, 'config.toml'), label = 'grok-home:config.toml';
  await fs.mkdir(parent);
  await fs.mkdir(replacement);
  await fs.writeFile(config, 'permission_mode = "ask"\n');
  const project = bytes => {
    renameSync(parent, path.join(home, 'original'));
    renameSync(replacement, parent);
    return grokConfigSecurityProjection(bytes);
  };
  const states = await snapshotControlFiles({...controlTarget(dir), extra: [{label, path: config, project}]});
  assert.equal(states.get(label), 'parent-changed');
});

test('multiline Grok config detects edits inside non-security strings', async t => {
  const dir = await makeRepo(t), home = await tempDir(t);
  const config = path.join(home, 'config.toml'), label = 'grok-home:config.toml';
  const bytes = 'description = """\nfirst line\n"""\npermission_mode = "ask"\n';
  await fs.writeFile(config, bytes);
  const target = {...controlTarget(dir), extra: [{label, path: config, project: grokConfigSecurityProjection}]};
  assertControlViolation(await controlChange(target, () => fs.writeFile(config, bytes.replace('first line', 'edited line'))), label);
});

for (const [parent, name, label] of [
  ['.claude', 'settings.json', 'worktree:.claude/'],
  ['.codex', 'config.toml', 'worktree:.codex/'],
  ['.git/hooks', 'pre-commit', 'git:hooks'],
  ['.git/info/nested', 'config', 'git:info/nested'],
]) {
  test(`control snapshot records a symlink replacing ${parent} without reading its target`, async t => {
    const dir = await makeRepo(t), outside = await tempDir(t), target = controlTarget(dir);
    const watched = path.join(dir, parent);
    await fs.mkdir(watched, {recursive: true});
    await fs.writeFile(path.join(watched, name), 'same bytes');
    await fs.writeFile(path.join(outside, name), 'same bytes');

    const result = await controlChange(target, async () => {
      await fs.rename(watched, path.join(path.dirname(dir), 'original'));
      await fs.symlink(outside, watched);
    });
    assert.equal(result.reason, 'permission_violation_observed');
    assert.ok(result.controlChanged.includes(label));
    const after = await snapshotControlFiles(target);
    assert.equal(after.get(label), `symlink:${outside}`);
    assert.ok(!after.has(`${label.replace(/\/$/, '')}/${name}`));
  });
}

test('replacement by an identical new file or a symlink is detected', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  const hook = path.join(target.gitCommonDir, 'hooks/pre-commit');
  const replacement = path.join(target.gitCommonDir, 'replacement');
  await fs.writeFile(hook, 'same bytes');
  await fs.writeFile(replacement, 'same bytes');
  assertControlViolation(await controlChange(target, () => fs.rename(replacement, hook)), 'git:hooks/pre-commit');
  assertControlViolation(await controlChange(target, async () => {
    await fs.unlink(hook);
    await fs.symlink('pre-commit.sample', hook);
  }), 'git:hooks/pre-commit');
});

test('more than 1000 hook entries collapse to one overflow state', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  const hooks = path.join(target.gitCommonDir, 'hooks');
  await fs.rm(hooks, {recursive: true, force: true});
  await fs.mkdir(hooks);
  for (let i = 0; i < 1000; i++) await fs.writeFile(path.join(hooks, String(i)), '');
  const before = await snapshotControlFiles(target);
  assert.equal(before.get('git:hooks'), undefined);
  assert.equal([...before].filter(([label]) => label.startsWith('git:hooks/')).length, 1000);
  const result = await controlChange(target, () => fs.writeFile(path.join(hooks, '1000'), ''));
  assert.equal(result.reason, 'permission_violation_observed');
  assert.ok(result.controlChanged.includes('git:hooks'));
  const after = await snapshotControlFiles(target);
  assert.deepEqual([...after].filter(([label]) => label.startsWith('git:hooks')), [['git:hooks', 'overflow']]);
});

test('arc, index, objects, logs and lock files are ignored', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  const result = await controlChange(target, async () => {
    await fs.mkdir(path.join(target.gitCommonDir, 'arc'));
    await fs.writeFile(path.join(target.gitCommonDir, 'arc/x'), 'lease');
    await fs.writeFile(path.join(dir, 'src/a.js'), 'allowed');
    git(dir, 'add', 'src/a.js');
    await fs.appendFile(path.join(target.gitCommonDir, 'logs/HEAD'), '\n');
    await fs.writeFile(path.join(target.gitCommonDir, 'objects/test-entry'), 'object');
    await fs.writeFile(path.join(target.gitCommonDir, 'info/exclude.lock'), 'lock');
  });
  assert.deepEqual(result.controlChanged, []);
  assert.equal(result.reason, null);
});

test('unchanged control files and absent .claude/.codex give no reason', async t => {
  const dir = await makeRepo(t);
  const result = await controlChange(controlTarget(dir), async () => {});
  assert.deepEqual(result.controlChanged, []);
  assert.equal(result.reason, null);
});

test('allowedPaths and read roles do not exempt control files', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  await fs.mkdir(path.join(dir, '.claude'));
  for (const role of ['arc_implementer', 'arc_reviewer']) {
    const result = await controlChange(target, () => fs.writeFile(path.join(dir, '.claude/settings.json'), role), {role, allowedPaths: ['.claude/']});
    assertControlViolation(result, 'worktree:.claude/settings.json');
  }
});

test('linked worktree sees common hooks and its own config.worktree', async t => {
  const dir = await makeRepo(t), worktree = path.join(path.dirname(dir), 'linked');
  git(dir, 'config', 'extensions.worktreeConfig', 'true');
  git(dir, 'worktree', 'add', '--detach', worktree);
  const target = {
    gitCommonDir: path.join(dir, '.git'),
    gitDir: git(worktree, 'rev-parse', '--absolute-git-dir').trim(),
    worktree,
  };
  assertControlViolation(await controlChange(target, () => fs.writeFile(path.join(target.gitCommonDir, 'hooks/post-checkout'), 'test')), 'git:hooks/post-checkout');
  assertControlViolation(await controlChange(target, () => git(worktree, 'config', '--worktree', 'core.filemode', 'true')), 'git:config.worktree');
});

test('snapshotControlFiles rejects relative paths, a missing gitCommonDir and an unreadable hooks directory', async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  for (const key of ['gitCommonDir', 'gitDir', 'worktree']) {
    await assert.rejects(snapshotControlFiles({...target, [key]: 'relative'}));
  }
  await assert.rejects(snapshotControlFiles({...target, gitCommonDir: path.join(dir, 'missing')}));
  await t.test('unreadable hooks directory', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o000 makes the hooks directory unreadable' : process.getuid?.() === 0}, async () => {
    const hooks = path.join(target.gitCommonDir, 'hooks'), {mode} = await fs.stat(hooks);
    await fs.chmod(hooks, 0o000);
    try {
      await assert.rejects(snapshotControlFiles(target), {code: 'EACCES'});
    } finally {
      await fs.chmod(hooks, mode);
    }
  });
});

test('snapshotControlFiles records an unreadable hooks subdirectory as a control change', {skip: process.platform === 'win32' ? 'POSIX-only: directory mode 0o000 makes the subdirectory unreadable' : process.getuid?.() === 0}, async t => {
  const dir = await makeRepo(t), target = controlTarget(dir);
  const subdir = path.join(target.gitCommonDir, 'hooks/x'), label = 'git:hooks/x/';
  await t.test('unreadable subtree', async t => {
    const result = await controlChange(target, async () => {
      await fs.mkdir(subdir);
      t.after(() => fs.chmod(subdir, 0o700));
      await fs.chmod(subdir, 0o000);
    });
    assertControlViolation(result, label);
    assert.equal((await snapshotControlFiles(target)).get(label), 'unreadable');
  });
});

test('claude user settings with a G8 widening key are detected', async t => {
  const cases = [
    [null, false],
    ['{}', false],
    ['{"sandbox":{"enabled":true,"allowUnsandboxedCommands":false,"filesystem":{"denyRead":[]},"network":{}}}', false],
    ['{"sandbox":{"enabled":false}}', true],
    ['{"sandbox":{"allowUnsandboxedCommands":true}}', true],
    ['{"sandbox":{"filesystem":{"allowWrite":[]}}}', true],
    ['{"sandbox":{"network":{"allowedDomains":[]}}}', true],
    ['{"sandbox":{"excludedCommands":[]}}', true],
    ['{', true],
    ['directory', true],
  ];
  for (const location of ['.claude', 'cli']) {
    for (const [contents, expected] of cases) {
      const userHome = await fs.realpath(await tempDir(t));
      const claudeHome = path.join(userHome, 'cli');
      if (contents !== null) {
        const dir = path.join(userHome, location);
        await fs.mkdir(dir);
        const file = path.join(dir, 'settings.json');
        if (contents === 'directory') await fs.mkdir(file);
        else await fs.writeFile(file, contents);
      }
      assert.equal(await roleObserve.claudeUserSettingsWidenScope?.({userHome, claudeHome, io: fs}),
        expected, `${location}: ${contents}`);
    }
  }
});

test('claudeProjectSettingsWidenScope checks both project settings files', async t => {
  const cases = [
    ['absent settings', null, null],
    ['benign settings', '{"permissions":{"allow":["Bash(npm test)"],"additionalDirectories":[]},"env":{"A":"1"}}', null],
    ['symlink', 'symlink', /regular file/],
    ['directory', 'directory', /regular file/],
    ['invalid JSON', '{', /invalid JSON/],
    ['additionalDirectories', '{"permissions":{"additionalDirectories":["../outside"]}}', /additionalDirectories/],
    ...['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].map(tool => [tool, `{"permissions":{"allow":["Bash(npm test)","${tool}(src/**)"]}}`, /permissions\.allow/]),
    ['hooks', '{"hooks":{}}', /hooks/],
    ['sandbox', '{"sandbox":null}', /sandbox/],
    ['defaultMode', '{"permissions":{"defaultMode":"default"}}', /defaultMode/],
  ];
  for (const [name, contents, expected] of cases) {
    await t.test(name, async t => {
      const worktree = await tempDir(t);
      const settings = path.join(worktree, '.claude/settings.local.json');
      if (contents !== null) {
        await fs.mkdir(path.dirname(settings));
        await fs.writeFile(path.join(worktree, '.claude/settings.json'), '{}');
        if (contents === 'symlink') await fs.symlink('settings.json', settings);
        else if (contents === 'directory') await fs.mkdir(settings);
        else await fs.writeFile(settings, contents);
      }
      const result = await roleObserve.claudeProjectSettingsWidenScope?.(worktree);
      if (expected === null) assert.equal(result, null);
      else {
        assert.match(result, expected);
        assert.match(result, /\.claude\/settings\.local\.json/);
      }
    });
  }
});

test('claudeProjectSettingsWidenScope allows only safe tool names in permissions.allow', async t => {
  const held = [['Write'], ['Edit'], [' Edit(//x/**)'], ['write(src/**)'], ['*'], ['mcp__srv__tool'], [1], 'Write'];
  const cases = [
    ...held.map(allow => [allow, '.claude/settings.json: permissions.allow']),
    [['Bash(npm test)', 'Read', 'Grep(**)', 'Glob', 'WebFetch(domain:x)', 'WebSearch'], null],
    [[' bash (npm test)', 'READ'], null],
  ];
  for (const [allow, expected] of cases) {
    await t.test(JSON.stringify(allow), async t => {
      const worktree = await tempDir(t), settings = path.join(worktree, '.claude/settings.json');
      await fs.mkdir(path.dirname(settings));
      await fs.writeFile(settings, JSON.stringify({permissions: {allow}}));
      const result = await roleObserve.claudeProjectSettingsWidenScope(worktree);
      assert.equal(result, expected);
    });
  }
});

test('claudeProjectSettingsWidenScope holds when .claude is a symlink even without settings files', async t => {
  await t.test('symlink to an empty outside directory', async t => {
    const worktree = await tempDir(t);
    const outside = await tempDir(t);
    await fs.symlink(outside, path.join(worktree, '.claude'));
    assert.ok(await roleObserve.claudeProjectSettingsWidenScope(worktree));
  });

  await t.test('regular file', async t => {
    const worktree = await tempDir(t);
    await fs.writeFile(path.join(worktree, '.claude'), '');
    assert.ok(await roleObserve.claudeProjectSettingsWidenScope(worktree));
  });
});

test('allowedPathsCoverControl', () => {
  for (const entry of ['.git/', '.git', '.git/hooks/pre-commit', './.git/config', '.GIT/hooks/', '.claude/', '.claude',
    '.claude/settings.json', '.claude/settings.local.json', '.Claude/Settings.json', '.codex/', '.codex/config.toml', '.', './']) {
    assert.equal(allowedPathsCoverControl([entry]), true, entry);
  }
  for (const entry of ['src/a.js', '.claude/agents/x.md', '.github/', '.gitignore', '.claude-plugin/x', '.codexrc']) {
    assert.equal(allowedPathsCoverControl([entry]), false, entry);
  }
  assert.equal(allowedPathsCoverControl([]), false);
});

test('pathsOverlap matches exact and directory-prefix entries symmetrically', () => {
  for (const [a, b, expected] of [
    [['src/'], ['src/a.js'], true],
    [['src/'], ['src2/'], false],
    [['src/a'], ['src/a/b'], false],
    [['src/a/'], ['src/a/b'], true],
    [['a.js'], ['a.js'], true],
    [['./src/'], ['src/x'], false],
    [[], ['src/'], false],
  ]) {
    assert.equal(roleObserve.pathsOverlap(a, b), expected);
    assert.equal(roleObserve.pathsOverlap(b, a), expected);
  }
});

const ownershipSnapshot = (files = [], control = []) => ({
  ...syntheticBranchSnapshot('a'),
  entries: new Map(files.map(file => [file, 'digest'])),
  control: new Map(control),
});
const ownershipInput = {
  role: 'arc_implementer',
  allowedPaths: ['mine/'],
  otherOwners: [
    {dispatchId: 'C', allowedPaths: ['owned/y']},
    {dispatchId: 'A', allowedPaths: ['owned/']},
  ],
};

test("detectViolations attributes changes inside another owner's allowedPaths", () => {
  const result = detectViolations({
    ...ownershipInput, before: ownershipSnapshot(), after: ownershipSnapshot(['owned/z', 'mine/x', 'owned/y']),
  });
  assert.equal(result.reason, null);
  assert.deepEqual(result.changedPaths, []);
  assert.deepEqual(result.attributedPaths, [
    {path: 'owned/y', owners: ['A', 'C']},
    {path: 'owned/z', owners: ['A']},
  ]);
  const rename = detectViolations({
    ...ownershipInput, before: ownershipSnapshot(['owned/a']), after: ownershipSnapshot(['mine/a']),
  });
  assert.equal(rename.reason, null);
  assert.deepEqual(rename.attributedPaths, [{path: 'owned/a', owners: ['A']}]);
});

test('detectViolations keeps unowned, control and rejected-advance paths as violations', () => {
  for (const [before, after, extra, changedPaths, controlChanged] of [
    [ownershipSnapshot(), ownershipSnapshot(['stray/z']), {}, ['stray/z'], []],
    [ownershipSnapshot(['stray/a']), ownershipSnapshot(['mine/a']), {}, ['stray/a'], []],
    [ownershipSnapshot(), ownershipSnapshot([], [['git:config', 'new']]), {}, [], ['git:config']],
    [ownershipSnapshot(), ownershipSnapshot(), {headAdvance: {state: 'rejected', outOfScopePaths: ['owned/q']}}, ['owned/q'], []],
  ]) {
    const result = detectViolations({...ownershipInput, before, after, ...extra});
    assert.equal(result.reason, 'permission_violation_observed');
    assert.deepEqual(result.changedPaths, changedPaths);
    assert.deepEqual(result.controlChanged, controlChanged);
  }
  const reviewer = detectViolations({
    ...ownershipInput, role: 'arc_reviewer', before: ownershipSnapshot(), after: ownershipSnapshot(['mine/x', 'owned/z']),
  });
  assert.equal(reviewer.reason, 'permission_violation_observed');
  assert.deepEqual(reviewer.changedPaths, ['mine/x']);
  assert.deepEqual(reviewer.attributedPaths, [{path: 'owned/z', owners: ['A']}]);
});

test('detectViolations without otherOwners only adds empty attributedPaths', () => {
  const input = {role: 'arc_implementer', allowedPaths: ['mine/'], before: ownershipSnapshot(), after: ownershipSnapshot(['stray/z'])};
  const result = detectViolations(input);
  assert.deepEqual(result, detectViolations({...input, otherOwners: []}));
  assert.deepEqual(result.attributedPaths, []);
});

test('toleratedRecord keeps the first 100 attributed paths and marks truncation', () => {
  const paths = Array.from({length: 101}, (_, i) => ({path: `owned/${String(i).padStart(3, '0')}`, owners: ['A']}));
  const record = roleObserve.toleratedRecord({
    toleratedRefs: ['refs/remotes/origin/main'], toleratedControl: ['git:info/refs'],
    toleratedCommitPaths: ['mine/x'], attributedPaths: [...paths].reverse(),
  });
  assert.deepEqual(record.attributed, paths.slice(0, 100));
  assert.equal(record.truncated, true);
  assert.deepEqual(Object.keys(record).filter(key => key !== 'truncated'), ['refs', 'control', 'commitPaths', 'attributed']);
  assert.equal(roleObserve.toleratedRecord({attributedPaths: []}), null);
});

test('T5c-bigint-identity: win32 control directories snapshot the exact handle identity', async t => {
  const {snapshotControlFiles} = await import('../../lib/runtime/role-observe.mjs');
  const {default: fsp} = await import('node:fs/promises');
  const {openSync, closeSync} = await import('node:fs');
  const big = 2n ** 60n + 1n;
  const key = name => name.replaceAll('/', '\\');
  const ids = new Map([['C:\\repo\\.git', 1n], ['C:\\repo\\.git\\hooks', 2n], ['C:\\repo\\.git\\hooks\\sub', big]]);
  const handles = new Map(), opened = [];
  t.mock.method(fsp, 'lstat', async name => {
    const ino = ids.get(key(name));
    if (ino === undefined) throw Object.assign(Error('missing'), {code: 'ENOENT'});
    return {isDirectory: () => true, isFile: () => false, isSymbolicLink: () => false, dev: 1, ino: Number(ino)};
  });
  t.mock.method(fsp, 'readdir', async name => key(name) === 'C:\\repo\\.git\\hooks' ? ['sub'] : []);
  const native = {
    openRoot(name) {
      const fd = openSync(os.devNull, 'r');
      handles.set(fd, key(name)); opened.push(fd);
      return fd;
    },
    fstat: fd => ({dev: 1n, ino: ids.get(handles.get(fd)), mode: 0n}),
  };
  t.mock.method(path, 'isAbsolute', () => true);
  const entries = await snapshotControlFiles({gitCommonDir: 'C:\\repo\\.git', gitDir: 'C:\\repo\\.git', worktree: 'C:\\repo'},
    {platform: 'win32', native});
  assert.equal(entries.get('git:hooks/sub/'), `directory:1:${big}`);
  assert.equal(String(big), '1152921504606846977');
  for (const fd of opened) assert.throws(() => closeSync(fd), {code: 'EBADF'});
});

test('resolveWorktree returns the worktree root in the native path form from a subdirectory', async t => {
  const dir = await makeRepo(t);
  const target = await roleObserve.resolveWorktree(path.join(dir, 'src'));
  assert.equal(target.realpath, await fs.realpath(dir));
  assert.equal(path.normalize(target.realpath), target.realpath);
  assert.equal(path.isAbsolute(target.gitCommonDir), true);
});

// F1-R1 (J83), real Windows only: a node binary planted as git.exe in the repository root must never be run.
test('F1-R1: win32 Git observation runs the PATH git, never a git.exe planted in the repository root', {skip: process.platform !== 'win32' && 'Windows only: cwd is searched before PATH only on win32'}, async t => {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'arc-f1-git-')));
  t.after(() => removeTree(parent));
  const repo = path.join(parent, 'repo');
  await fs.mkdir(repo);
  const git = (...args) => { const result = spawnSync('git', ['-C', repo, ...args], {cwd: parent, encoding: 'utf8'}); assert.equal(result.status, 0, result.stderr); return result; };
  git('init', '-q');
  git('config', 'user.email', 'f1@example.invalid');
  git('config', 'user.name', 'f1');
  await fs.writeFile(path.join(repo, 'a.txt'), 'one');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'init');
  // The planted binary is excluded so it does not show up as an untracked file in the observed inventory.
  await fs.appendFile(path.join(repo, '.git', 'info', 'exclude'), 'git.exe\n');
  await fs.copyFile(process.execPath, path.join(repo, 'git.exe'));
  const bare = spawnSync('git', ['--version'], {cwd: repo, encoding: 'utf8', timeout: 20000});
  t.diagnostic(`control: bare-name git in the repository ran ${bare.error ? `nothing (${bare.error.code})` : `status=${bare.status} stdout=${JSON.stringify((bare.stdout ?? '').slice(0, 60))} stderr=${JSON.stringify((bare.stderr ?? '').slice(0, 60))}`}`);
  const target = await roleObserve.resolveWorktree(repo);
  assert.equal(target.realpath, repo);
  assert.equal((await observeCooperativeTarget(repo)).realpath, repo);
  assert.equal((await observeWorkspace(repo)).realpath, repo);
  const changes = await readCooperativeChanges({state: {target, tasks: []}});
  assert.deepEqual(changes.transitionSnapshot.files.map(file => file.path), ['a.txt']);
  const runner = createGitRunner();
  assert.equal(typeof await runner(repo, ['rev-parse', '--show-toplevel']), 'string');
});
