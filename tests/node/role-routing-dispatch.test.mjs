import {runWorkflowCommand} from '../../lib/runtime/command.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import childProcess, {spawn} from 'node:child_process';
import {createRoutingFixture, legacyDispatchCases, legacyDispatchFixture} from './role-fixtures.mjs';
import {prepareCooperativeAssignmentFixture} from './fixtures/cooperative-assignment.mjs';
import {platformSandboxHold} from '../../lib/runtime/role-bridge-args.mjs';
import {BRIDGE_GATE_RESULTS, CLAUDE_SANDBOX_SETTINGS, DESKTOP_CHECKLIST_PASSED, DEFAULT_POLICY, bridgeGateReasons, reason} from '../../lib/runtime/role-dispatch-policy.mjs';
import {dispatchDirectory, listLeases, readLease, writeLease, createLease, writeRepositoryRecord} from '../../lib/runtime/role-dispatch-store.mjs';
import {prepareRoleDispatch, routingStatus} from '../../lib/runtime/role-routing.mjs';
import {workflowStatePath} from '../../lib/runtime/scope.mjs';
import {cancelRoleDispatch, recordRoleObservation, runBridgeDispatch} from '../../lib/runtime/role-bridge.mjs';
import {buildBridgeInvocation} from '../../lib/runtime/role-supervisor.mjs';
import {resolveWorktree} from '../../lib/runtime/role-observe.mjs';
import {TOOL_ACCESS_CONDITIONS, TOOL_ACCESS_GATES} from '../../lib/runtime/tool-access.mjs';
import {PLAYWRIGHT_CHROMIUM_EXECUTABLE, SANDBOX_EXEC} from '../../lib/runtime/host-service.mjs';
import {DEFAULT_PLATFORM_REGISTRY, createPlatformRegistry, routingProfileFile, RUNTIME_PLATFORMS} from '../../lib/runtime/platform-registry.mjs';
import {createDispatchIndex} from '../../lib/watch/dispatch.mjs';
import {dispatchLabel} from '../../lib/watch/labels.mjs';
import {renderHuman} from '../../lib/watch/render.mjs';

const DAY = 86400000;
const policyWith = (over = {}) => ({...DEFAULT_POLICY, probeTimeoutMs: 10000, lockRetryMs: 300, ...over, gates: {...DEFAULT_POLICY.gates, ...over.gates}});
let counter = 0;
const request = (role, extra = {}) => { counter += 1; return {role, requestId: `req-${counter}`, taskId: `T${counter}`, ...(role === 'arc_implementer' ? {uiSurfaces: ['none'], allowedPaths: ['src/'], planRef: omittedPlan} : role === 'arc_tester' ? {uiSurfaces: ['none'], mode: 'task'} : {}), ...extra}; };
// policyWith defaults to a generous probe timeout so CPU load cannot cause a spurious hold; only the hang scenario overrides it.
const prepare = (f, assignment, {policy = policyWith(), now, context, hostOs = 'darwin'} = {}) => prepareRoleDispatch({context: context ?? f.context(), assignment, expectedRevision: f.revision, now, policy, hostOs});
const cancel = (f, dispatchId) => cancelRoleDispatch({context: f.context(), dispatchId});
const codes = result => result.reasons.map(reason => reason.code);
const leaseCount = async f => {
  try {
    return (await fs.readdir(dispatchDirectory(f.claudeHome)))
      .filter(name => name.endsWith('.json') && !name.startsWith('.') && !name.endsWith('.heartbeat.json')).length;
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    throw error;
  }
};
const okClis = async (f, claudeVersion = '2.1.322 (Claude Code)', codexVersion = 'codex-cli 0.167.0') => { await f.cli('claude', {version: claudeVersion}); await f.cli('codex', {version: codexVersion}); };
const skipRoot = t => process.getuid?.() === 0 && t.skip('root ignores directory permissions');

const planBytes = '- [ ] T3\n';
const planHash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const approvedPlan = {kind: 'plan', path: 'plan.md', approvedSha256: planHash(planBytes)};
const designBytes = '# design\n';
const approvedDesign = {kind: 'design', path: 'design.md', approvedSha256: planHash(designBytes)};
const designGateDocument = {...approvedDesign, pendingSha256: null, status: 'ok'};
const planRef = (documents = [approvedDesign, approvedPlan], depth = 'Planned') => ({depth, approvalRef: 'approved-fixture', documents});
const omittedPlan = {depth: 'Scoped', omissionReason: 'test fixture'};

async function planFixture(t, {combinedDocs = false, ...options} = {}) {
  const f = await createRoutingFixture(t, options);
  await okClis(f);
  const git = (...args) => childProcess.execFileSync('git', args, {cwd: f.cwd, encoding: 'utf8'}).trim();
  await fs.writeFile(path.join(f.cwd, approvedDesign.path), designBytes);
  git('add', '--', approvedDesign.path);
  if (!combinedDocs) git('commit', '-qm', 'Add approved design');
  const write = bytes => fs.writeFile(path.join(f.cwd, approvedPlan.path), bytes);
  const stage = () => git('add', '--', approvedPlan.path);
  const commit = async bytes => {
    await write(bytes);
    stage();
    git('commit', '-qm', 'Update planning document');
  };
  const dispatch = (ref = planRef(), options) => prepare(f, request('arc_implementer', {planRef: ref}), options);
  const prepareAssignment = (assignment, workflowId = f.context().workflowId) => prepareCooperativeAssignmentFixture({
    cwd: f.cwd, workflowId, assignment, commit: git('rev-parse', 'HEAD'),
  });
  return {f, git, write, stage, commit, dispatch, prepareAssignment};
}

test('AC1 planRef and mode role rules', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const spec = {...approvedPlan, kind: 'spec'};
  for (const [name, role, extra] of [
    ['missing planRef', 'arc_implementer', {}],
    ['implementer with mode', 'arc_implementer', {planRef: omittedPlan, mode: 'task'}],
    ['missing mode', 'arc_tester', {}],
    ['invalid mode', 'arc_tester', {mode: 'full'}],
    ['tester with planRef', 'arc_tester', {mode: 'task', planRef: omittedPlan}],
    ['planner with planRef', 'arc_planner', {planRef: omittedPlan}],
    ['planner with mode', 'arc_planner', {mode: 'task'}],
    ['Planned with spec', 'arc_implementer', {planRef: planRef([approvedDesign, {...spec, path: 'spec.md'}, approvedPlan])}],
    ['Planned plan only', 'arc_implementer', {planRef: planRef([approvedPlan])}],
    ['Planned design only', 'arc_implementer', {planRef: planRef([approvedDesign])}],
    ['Architectural with design', 'arc_implementer', {planRef: planRef([{...spec, path: 'spec.md'}, approvedPlan, approvedDesign], 'Architectural')}],
    ['Architectural without plan', 'arc_implementer', {planRef: planRef([spec], 'Architectural')}],
    ['17 documents', 'arc_implementer', {planRef: planRef([approvedDesign, ...Array.from({length: 16}, (_, i) => ({...approvedPlan, path: `plan-${i}.md`}))])}],
    ['duplicate paths', 'arc_implementer', {planRef: planRef([approvedDesign, approvedPlan, approvedPlan])}],
    ['duplicate hashes', 'arc_implementer', {planRef: planRef([approvedDesign, {...approvedPlan, pendingSha256: approvedPlan.approvedSha256}])}],
    ['extra reference key', 'arc_implementer', {planRef: {...planRef(), extra: true}}],
    ['extra document key', 'arc_implementer', {planRef: planRef([approvedDesign, {...approvedPlan, extra: true}])}],
    ['empty approvalRef', 'arc_implementer', {planRef: {...planRef(), approvalRef: ''}}],
    ['control character in omissionReason', 'arc_implementer', {planRef: {...omittedPlan, omissionReason: 'test\nfixture'}}],
    ['omitted Planned', 'arc_implementer', {planRef: {...omittedPlan, depth: 'Planned'}}],
  ]) {
    await t.test(name, async () => {
      const assignment = {role, requestId: name, taskId: name, ...(role === 'arc_implementer' ? {allowedPaths: ['src/']} : {}), ...extra};
      const before = await leaseCount(f);
      const result = await prepare(f, assignment);
      assert.equal(result.decision, 'deny');
      assert.deepEqual(codes(result), ['invalid_request']);
      assert.equal(await leaseCount(f), before);
    });
  }
});

async function assertPlanHold(repo, result, reason, status, designStatus = 'ok') {
  assert.equal(result.decision, 'hold');
  assert.ok(codes(result).includes(reason));
  assert.deepEqual(result.planCheck.documents, [
    {path: 'design.md', kind: 'design', status: designStatus},
    {path: 'plan.md', kind: 'plan', status},
  ]);
  assert.equal(await leaseCount(repo.f), 0);
}

test('AC2 uncommitted plan holds with not_committed', async t => {
  const repo = await planFixture(t);
  await repo.write(planBytes);
  await assertPlanHold(repo, await repo.dispatch(), 'plan_documents_uncommitted', 'not_committed');
});

test('AC3 staged and working_tree_changed hold as uncommitted', async t => {
  for (const status of ['staged', 'working_tree_changed']) {
    await t.test(status, async t => {
      const repo = await planFixture(t);
      await repo.commit(planBytes);
      await repo.write('- [x] T3\n');
      if (status === 'staged') repo.stage();
      await assertPlanHold(repo, await repo.dispatch(), 'plan_documents_uncommitted', status);
    });
  }
});

test('T9 documented plan holds without cooperative workflow state', async t => {
  const repo = await planFixture(t);
  await repo.commit(planBytes);

  const result = await repo.dispatch();

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['cooperative_assignment_missing']);
  assert.deepEqual(result.planCheck.documents.map(doc => doc.status), ['ok', 'ok']);
  assert.equal(await leaseCount(repo.f), 0);
  await assert.rejects(fs.stat(path.join(repo.f.cwd, '.git', 'arc', 'workflows')), {code: 'ENOENT'});
});

test('missing cooperative assignment is reported with a busy routing lock', async t => {
  const repo = await planFixture(t);
  await repo.commit(planBytes);
  const lock = await writeForeignLock(repo.f);

  const result = await repo.dispatch(planRef(), {policy: policyWith({lockRetryMs: 0})});

  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result).sort(), ['activation_unverified', 'cooperative_assignment_missing']);
  assert.deepEqual(result.residualPaths, [lock]);
  assert.equal(await leaseCount(repo.f), 0);
});

test('missing cooperative assignment is reported with capacity and duplicate decisions', async t => {
  const repo = await planFixture(t);
  await repo.commit(planBytes);
  const leases = [];
  for (let index = 0; index < 5; index += 1) {
    leases.push(await capacityLease(repo.f, `running-${index}`, {
      workflowId: repo.f.context().workflowId, state: 'running', updatedAt: capacityTime(index),
    }));
  }

  const held = await repo.dispatch(planRef(), {now: capacityNow});
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held).sort(), ['capacity_exhausted', 'cooperative_assignment_missing']);
  assert.equal(held.blockingDispatches.total, 5);

  const duplicate = await prepare(repo.f, request('arc_implementer', {
    planRef: planRef(), requestId: leases[0].requestId,
  }), {now: capacityNow});
  assert.equal(duplicate.decision, 'deny');
  assert.deepEqual(codes(duplicate).sort(), ['capacity_exhausted', 'cooperative_assignment_missing', 'duplicate_dispatch']);
  assert.equal(await leaseCount(repo.f), 5);
});

test('T9 documented plan requires this workflow, task and path set', async t => {
  const repo = await planFixture(t, {combinedDocs: true});
  await repo.commit(planBytes);
  const {f} = repo;
  const assignment = request('arc_implementer', {planRef: planRef(), allowedPaths: ['src/a.js', 'src/b.js']});
  await repo.prepareAssignment(assignment);
  const statePath = await workflowStatePath(await resolveWorktree(f.cwd), f.context().workflowId);
  const before = await fs.readFile(statePath);

  const holds = async (candidate, options) => {
    const result = await prepare(f, candidate, options);
    assert.equal(result.decision, 'hold');
    assert.deepEqual(codes(result), ['cooperative_assignment_missing']);
    assert.equal(await leaseCount(f), 0);
  };
  await holds(assignment, {context: f.context({workflowId: 'other-workflow'})});
  await holds({...assignment, taskId: 'other-task'});
  await holds({...assignment, allowedPaths: ['src/a.js']});
  await holds({...assignment, allowedPaths: ['src/a.js', 'src/c.js']});
  assert.deepEqual(await fs.readFile(statePath), before);

  const result = await prepare(f, {...assignment, allowedPaths: ['src/b.js', 'src/a.js']});
  assert.equal(result.decision, 'allow');
  assert.deepEqual(await fs.readFile(statePath), before);
  await assert.rejects(fs.stat(`${statePath}.lock`), {code: 'ENOENT'});
  await cancel(f, result.dispatchId);

  await fs.truncate(statePath, 1);
  const damaged = await prepare(f, {...assignment, requestId: 'damaged-state'});
  assert.equal(damaged.decision, 'hold');
  assert.deepEqual(codes(damaged), ['cooperative_assignment_missing']);
});

test('AC4 committed approved plan allows v5 plan gate', async t => {
  const repo = await planFixture(t, {combinedDocs: true});
  await repo.commit(planBytes);
  const {f} = repo;
  const assignment = request('arc_implementer', {planRef: planRef()});
  await repo.prepareAssignment(assignment);
  const {code, json, stderr} = await runRequest(f, 'prepare-dispatch', {
    hostPlatform: 'claude', executionEnvironment: 'claude-cli', expectedRevision: f.revision,
    ...assignment,
  });
  assert.equal(code, 0, JSON.stringify(json) ?? stderr);
  assert.equal(json.decision, 'allow');
  const lease = await readLease(f.claudeHome, json.dispatchId);
  const head = repo.git('rev-parse', 'HEAD');
  assert.equal(lease.version, 5);
  assert.deepEqual(lease.gate, {kind: 'plan', depth: 'Planned', approvalRef: 'approved-fixture', head,
    documents: [designGateDocument, {...approvedPlan, pendingSha256: null, status: 'ok'}]});
  assert.deepEqual(json.gate, lease.gate);
  assert.deepEqual(json.planCheck, {head, documents: [{path: 'design.md', kind: 'design', status: 'ok'}, {path: 'plan.md', kind: 'plan', status: 'ok'}]});
});

test('AC5 progress-only allows; other change and missing hash hold unverified', async t => {
  await t.test('progress-only', async t => {
    const repo = await planFixture(t, {combinedDocs: true});
    await repo.commit(planBytes);
    const assignment = request('arc_implementer', {planRef: planRef()});
    await repo.prepareAssignment(assignment);
    await repo.commit('- [x] T3\nT3 accepted\n');
    const result = await prepare(repo.f, assignment);
    assert.equal(result.decision, 'allow');
    assert.equal(result.planCheck.documents[1].status, 'ok');
  });
  for (const status of ['not_progress_only', 'approved_not_found']) {
    await t.test(status, async t => {
      const repo = await planFixture(t);
      if (status === 'not_progress_only') await repo.commit(planBytes);
      await repo.commit('- [ ] Different task\n');
      await assertPlanHold(repo, await repo.dispatch(), 'plan_documents_unverified', status);
    });
  }
});

test('AC6 pending revision allows with status pending', async t => {
  const repo = await planFixture(t, {combinedDocs: true});
  await repo.commit(planBytes);
  const assignment = request('arc_implementer', {planRef: planRef()});
  await repo.prepareAssignment(assignment);
  const pending = 'Revised plan\n';
  await repo.write(pending);
  const document = {...approvedPlan, pendingSha256: planHash(pending)};
  const result = await prepare(repo.f, {...assignment, planRef: planRef([approvedDesign, document])});
  assert.equal(result.decision, 'allow');
  assert.equal(result.planCheck.documents[1].status, 'pending');
  const lease = await readLease(repo.f.claudeHome, result.dispatchId);
  assert.deepEqual(lease.gate.documents, [designGateDocument, {...document, status: 'pending'}]);
});

test('AC7 git failure holds unverified', async t => {
  const repo = await planFixture(t);
  const result = await repo.dispatch(planRef(), {context: repo.f.context({cwd: repo.f.base})});
  await assertPlanHold(repo, result, 'plan_documents_unverified', 'git_failed', 'git_failed');
  assert.equal(result.planCheck.head, null);
});

test('AC8 plan reason joins other hold reasons', async t => {
  const repo = await planFixture(t);
  const first = await prepare(repo.f, request('arc_planner', {requestId: 'duplicate-plan-request'}));
  assert.equal(first.decision, 'allow');
  const result = await prepare(repo.f, request('arc_implementer', {requestId: 'duplicate-plan-request', planRef: planRef()}));
  assert.equal(result.decision, 'deny');
  assert.deepEqual(new Set(codes(result)), new Set(['duplicate_dispatch', 'plan_documents_uncommitted']));
  assert.equal(result.planCheck.documents[1].status, 'not_committed');
  assert.equal(await leaseCount(repo.f), 1);
});

test('AC8b plan reason joins capacity_exhausted', async t => {
  const repo = await planFixture(t, {limits: {total: 100, concurrent: 1}});
  assert.equal((await prepare(repo.f, request('arc_planner'))).decision, 'allow');
  const result = await repo.dispatch();
  assert.equal(result.decision, 'hold');
  assert.deepEqual(new Set(codes(result)), new Set(['plan_documents_uncommitted', 'capacity_exhausted']));
  assert.equal(result.planCheck.documents[1].status, 'not_committed');
});

test('AC9 omitted planRef records plan-omitted; Bounded becomes Planned', async t => {
  const repo = await planFixture(t, {combinedDocs: true});
  const omitted = await repo.dispatch(omittedPlan);
  assert.equal(omitted.decision, 'allow');
  const omittedGate = {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'test fixture'};
  assert.deepEqual(omitted.gate, omittedGate);
  assert.deepEqual((await readLease(repo.f.claudeHome, omitted.dispatchId)).gate, omittedGate);
  assert.equal(Object.hasOwn(omitted, 'planCheck'), false);
  await repo.commit(planBytes);
  const assignment = request('arc_implementer', {planRef: planRef([approvedDesign, approvedPlan], 'Bounded')});
  await repo.prepareAssignment(assignment);
  const bounded = await prepare(repo.f, assignment);
  assert.equal(bounded.decision, 'allow');
  assert.equal(bounded.gate.depth, 'Planned');
  assert.equal(bounded.gate.documents.length, 2);
});

test('AC10 tester mode recorded in lease and result gate', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  for (const mode of ['task', 'final', 'baseline']) {
    const result = await prepare(f, mode === 'final' ? finalTester('initial') : request('arc_tester', {mode}));
    assert.equal(result.decision, 'allow');
    assert.deepEqual(result.gate, mode === 'final' ? scopedFinal('initial') : {kind: 'tester', mode});
    assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).gate, result.gate);
  }
});

test('legacy dispatch observe cancel and watch label', async t => {
  const f = await legacyDispatchFixture(t);
  const index = createDispatchIndex({storeDir: f.storeDir});
  for (const {hostPlatform, targetPlatform, profileName} of legacyDispatchCases) {
    await t.test(hostPlatform, async () => {
      const context = f.context({hostPlatform, executionEnvironment: hostPlatform + '-cli'});
      const records = [
        ['arc_qa', 'old1', targetPlatform === 'codex' ? 'arc_routing_qa' : 'arc-routing-qa'],
        ['arc-routing-qa', 'old2', 'arc-routing-qa'],
        ['arc_routing_qa', 'old3', 'arc_routing_qa'],
        ['arc_tester', 'new1', profileName]
      ];
      for (const [role, prefix] of records) {
        await f.seed({hostPlatform, targetPlatform, role, dispatchId: prefix + '-' + hostPlatform});
      }
      await index.scan({gitCommonDirs: []});
      for (const [role, prefix, expectedProfile] of records) {
        const dispatchId = prefix + '-' + hostPlatform;
        const observed = await recordRoleObservation({context, dispatchId});
        const cancelled = await cancelRoleDispatch({context, dispatchId});
        assert.equal(observed.decision, 'allow', role);
        assert.equal(observed.routeStatus, 'reserved', role);
        assert.equal(cancelled.decision, 'allow', role);
        assert.equal(cancelled.routeStatus, 'cancelled', role);
        assert.equal((await readLease(f.claudeHome, dispatchId)).role, role);
        const ref = index.byId(dispatchId);
        const label = dispatchLabel(ref.rawRole, dispatchId);
        const rendered = renderHuman({kind: 'agent', role: ref.role, label, text: 'dispatch result'}, {width: 100, color: false});
        assert.equal(label, 'tester@' + prefix, role);
        assert.match(rendered, /\bTESTER\b/, role);
        for (const output of [observed, cancelled]) {
          assert.equal(output.role, 'arc_tester', role);
          assert.equal(output.profileName, expectedProfile, role);
        }
      }
    });
  }
  const dispatchId = 'legacy-reserved';
  const file = await f.seed({dispatchId, role: 'arc_qa', hostPlatform: 'claude', targetPlatform: 'codex'});
  const before = await fs.readFile(file);
  const result = await runBridgeDispatch({context: f.context(), dispatchId, brief: 'start',
    startSupervisor: async () => assert.fail('legacy dispatch must not start a supervisor')});
  assert.equal(result.decision, 'deny');
  assert.deepEqual(await fs.readFile(file), before);
});

test('default bridge policy passes G1 and GK1, holds Desktop and requires per-call escalation for G2', () => {
  assert.deepEqual(BRIDGE_GATE_RESULTS, {G1: 'pass', G2: 'escalation', G3: 'pass', G4: 'pass', G5: 'wide', G6: 'strict', G7: 'pass', G8: 'pass', GG1: 'fail', GG2: 'fail', GK1: 'pass', GK2: 'approval', GW1: 'pass', GW2: 'pass'});
  assert.equal(Object.isFrozen(BRIDGE_GATE_RESULTS), true);
  assert.deepEqual(DESKTOP_CHECKLIST_PASSED, {'claude-desktop': false, 'codex-desktop': false});
  assert.equal(DEFAULT_POLICY.gates, BRIDGE_GATE_RESULTS);
});

test('CLAUDE_SANDBOX_SETTINGS records the measured D2 object, deep-frozen', () => {
  assert.deepEqual(CLAUDE_SANDBOX_SETTINGS, {
    permissions: {deny: ['Edit(./.git/**)']},
    sandbox: {
      enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false, failIfUnavailable: true,
      filesystem: {denyWrite: ['./.git']},
    },
  });
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS), true);
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS.permissions), true);
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS.permissions.deny), true);
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS.sandbox), true);
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS.sandbox.filesystem), true);
  assert.equal(Object.isFrozen(CLAUDE_SANDBOX_SETTINGS.sandbox.filesystem.denyWrite), true);
  assert.equal(DEFAULT_POLICY.claudeSandboxSettings, CLAUDE_SANDBOX_SETTINGS);
});

test('default Codex host permits Claude bridge gates and honors injected G1 and G2 failures', () => {
  const input = {platform: 'claude', role: 'arc_planner', hostPlatform: 'codex'};
  assert.deepEqual(bridgeGateReasons(input), []);
  assert.deepEqual(bridgeGateReasons({...input, policy: policyWith({gates: {G1: 'pass', G2: 'fail'}})}), ['host_sandbox_blocked']);
  for (const role of ['arc_implementer', 'arc_tester']) {
    assert.deepEqual(bridgeGateReasons({...input, role}), [], role);
    assert.deepEqual(bridgeGateReasons({...input, role, policy: policyWith({gates: {G1: 'fail'}})}), ['permission_scope_unverified'], role);
  }
});

test('default Codex CLI policy allows Claude bridge roles and injected G1 failure holds writing roles', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_planner: 'claude', arc_reviewer: 'claude', arc_implementer: 'claude', arc_tester: 'claude'}});
  await okClis(f);
  for (const role of ['arc_planner', 'arc_reviewer', 'arc_implementer', 'arc_tester']) {
    const result = await prepare(f, request(role), {policy: DEFAULT_POLICY});
    try {
      assert.equal(result.decision, 'allow', role);
      assert.equal(result.route, 'bridge', role);
      assert.equal(result.supportStatus, 'unverified', role);
      assert.deepEqual(codes(result), [], role);
      assert.ok(result.dispatchId, role);
    } finally { if (result.dispatchId) await cancel(f, result.dispatchId); }
  }
  for (const role of ['arc_implementer', 'arc_tester']) {
    const result = await prepare(f, request(role), {policy: policyWith({gates: {G1: 'fail'}})});
    assert.equal(result.decision, 'hold', role);
    assert.deepEqual(codes(result), ['permission_scope_unverified'], role);
  }
});

test('default Desktop policy holds Codex native and bridge roles and Claude hosts for environment verification', async t => {
  const codex = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_planner: 'claude'}});
  await okClis(codex);
  for (const [role, route] of [['arc_planner', 'bridge'], ['arc_scouter', 'native']]) {
    const result = await prepare(codex, request(role), {policy: DEFAULT_POLICY, context: codex.context({executionEnvironment: 'codex-desktop'})});
    assert.equal(result.decision, 'hold', role);
    assert.equal(result.route, route, role);
    assert.deepEqual(codes(result), ['environment_unverified'], role);
    assert.equal(codes(result).includes('host_sandbox_blocked'), false, role);
  }
  const claude = await createRoutingFixture(t);
  await okClis(claude);
  const result = await prepare(claude, request('arc_planner'), {policy: DEFAULT_POLICY, context: claude.context({executionEnvironment: 'claude-desktop'})});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['environment_unverified']);
});

test('Desktop release condition tells terminal sessions to redeclare a CLI environment', () => {
  assert.deepEqual(reason('environment_unverified'), {
    code: 'environment_unverified',
    releaseCondition: 'Desktop hosts are held in this release. If this session is not running inside a Desktop app (for example a terminal or IDE terminal session), declare a CLI environment (claude-cli or codex-cli or gemini-cli or grok-cli) instead; otherwise use a CLI host or a later ARC update that changes the support status.',
  });
});

test('default Codex host maps Claude planner dispatch-directory and Claude-anchor-home EACCES to host_sandbox_blocked', async t => {
  if (skipRoot(t)) return;
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_planner: 'claude'}});
  await okClis(f);
  await fs.mkdir(dispatchDirectory(f.claudeHome), {mode: 0o700});
  for (const directory of [dispatchDirectory(f.claudeHome), f.claudeHome]) {
    await fs.chmod(directory, 0o500);
    try {
      const result = await prepare(f, request('arc_planner'), {policy: DEFAULT_POLICY});
      assert.equal(result.decision, 'hold');
      assert.deepEqual(codes(result), ['host_sandbox_blocked']);
    } finally { await fs.chmod(directory, 0o700); }
  }
});

test('routing-status returns revision, per-role routes, profile names and auth without creating leases', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const status = await routingStatus({context: f.context(), policy: policyWith()});
  assert.equal(status.decision, 'allow');
  assert.equal(status.revision, f.revision);
  assert.equal(status.hostPlatform, 'claude');
  assert.equal(status.roles.arc_tester.route, 'bridge');
  assert.equal(status.roles.arc_tester.platform, 'codex');
  assert.equal(status.roles.arc_tester.profileName, 'arc_routing_tester');
  assert.equal(status.roles.arc_tester.revisionTag, `[arc-routing rev ${f.revision}]`);
  assert.equal(status.roles.arc_planner.route, 'native');
  assert.equal(status.roles.arc_planner.profileName, 'arc-routing-planner');
  assert.equal(status.platforms.codex.authentication.status, 'Available');
  assert.equal(status.platforms.codex.cliVersion.version, '0.167.0');
  assert.deepEqual(status.platforms.claude.cliVersion, {version: '2.1.322'});
  assert.deepEqual(status.pruned, {removed: 0, errors: 0});
  assert.deepEqual(status.reasons, []);
  assert.equal(await leaseCount(f), 0);
  assert.equal(JSON.stringify(status).includes('Logged in'), false);
});

test('routing-status holds activation_unverified on marker hash mismatch', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const file = path.join(f.claudeHome, 'agents/arc-routing-planner.md'), bytes = await fs.readFile(file);
  await fs.writeFile(file, Buffer.concat([bytes, Buffer.from(' ')]));
  const status = await routingStatus({context: f.context(), policy: policyWith()});
  assert.equal(status.decision, 'hold');
  assert.deepEqual(codes(status), ['activation_unverified']);
  assert.ok(status.reasons[0].releaseCondition);
  assert.equal(await leaseCount(f), 0);
});

test('prepare-dispatch allows native and bridge with reserved lease and initial claims', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex', arc_implementer: 'codex'}});
  await okClis(f);
  const native = await prepare(f, request('arc_planner')), tester = await prepare(f, request('arc_tester')), impl = await prepare(f, request('arc_implementer'));
  for (const result of [native, tester, impl]) {
    assert.equal(result.decision, 'allow');
    assert.equal(result.routeStatus, 'reserved');
    assert.equal(result.supportStatus, 'unverified');
    assert.deepEqual(result.reasons, []);
    assert.match(result.dispatchId, /^[A-Za-z0-9._-]+$/);
  }
  assert.equal(native.route, 'native');
  assert.equal(native.profileName, 'arc-routing-planner');
  assert.equal(tester.route, 'bridge');
  assert.equal(tester.profileName, 'arc_routing_tester');
  for (const level of Object.values(native.claims).map(claim => claim.level)) assert.equal(level, 'operator-attested');
  assert.equal(native.claims.permissions.source, 'prompt-contract');
  assert.equal(native.claims.identity.source, 'orchestrator');
  for (const claim of Object.values(tester.claims)) assert.equal(claim.level, 'unverified');
  const leases = {native: await readLease(f.claudeHome, native.dispatchId), tester: await readLease(f.claudeHome, tester.dispatchId), impl: await readLease(f.claudeHome, impl.dispatchId)};
  assert.equal(leases.native.timeoutMinutes, 20);
  assert.equal(leases.tester.timeoutMinutes, 60);
  assert.equal(leases.impl.timeoutMinutes, 60);
  assert.equal(leases.impl.state, 'reserved');
  assert.deepEqual(leases.impl.allowedPaths, ['src/']);
  assert.equal(leases.impl.revision, f.revision);
  assert.equal(leases.impl.workflowId, 'wf-1');
  assert.match(leases.impl.profileHash, /^sha256:[a-f0-9]{64}$/);
  assert.equal((await fs.stat(path.join(dispatchDirectory(f.claudeHome), `${tester.dispatchId}.json`))).mode & 0o777, 0o600);
  await assert.rejects(fs.access(path.join(f.claudeHome, 'arc-role-platform-routing.lock')), {code: 'ENOENT'});
});

test('prepare-dispatch never emits native_provider_unavailable, capacity_unverified or model_effort_observer_unavailable', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const seen = [];
  for (const role of ['arc_planner', 'arc_tester']) seen.push(...codes(await prepare(f, request(role))));
  await f.cli('codex', {auth: 'unauthorized', version: 'codex-cli 0.167.0'});
  seen.push(...codes(await prepare(f, request('arc_tester'))));
  await f.cli('codex', {version: 'garbage'});
  seen.push(...codes(await prepare(f, request('arc_tester'))));
  assert.ok(seen.length > 0);
  for (const code of ['native_provider_unavailable', 'capacity_unverified', 'model_effort_observer_unavailable']) assert.equal(seen.includes(code), false, code);
});

test('prepare-dispatch maps CLI absence, unauthorized and probe failure to Not Available, Unauthorized, Incomplete holds', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await f.cli('claude', {version: '2.1.322'});
  let result = await prepare(f, request('arc_tester'));
  assert.equal(result.decision, 'hold');
  assert.equal(result.authentication.status, 'Not Available');
  assert.ok(codes(result).includes('Not Available'));
  assert.equal(result.dispatchId, null);
  for (const [auth, status] of [['unauthorized', 'Unauthorized'], ['error', 'Incomplete'], ['hang', 'Incomplete']]) {
    await f.cli('codex', {auth, version: 'codex-cli 0.167.0'});
    result = await prepare(f, request('arc_tester'), {policy: policyWith({probeTimeoutMs: 500})}); // the hang scenario needs a short probe timeout
    assert.equal(result.decision, 'hold', auth);
    assert.equal(result.routeStatus, 'held');
    assert.equal(result.authentication.status, status, auth);
    assert.ok(codes(result).includes(status), auth);
    assert.ok(result.reasons.every(reason => reason.releaseCondition));
  }
  assert.equal(await leaseCount(f), 0);
});

test('bridge CLI versions are reported but never gate dispatch', async t => {
  const passing = policyWith({gates: {G1: 'pass', G2: 'pass'}});
  const claudeHost = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  for (const [version, parsed] of [['codex-cli 0.167.0', '0.167.0'], ['codex-cli 0.169.0', '0.169.0'], ['codex-cli 0.166.9', '0.166.9'], ['garbage', null]]) {
    await claudeHost.cli('claude', {version: 'garbage'}); await claudeHost.cli('codex', {version});
    const bridge = await prepare(claudeHost, request('arc_tester'), {policy: passing});
    assert.equal(bridge.decision, 'allow', version);
    assert.ok(!codes(bridge).includes('permission_scope_unverified'), version);
    assert.deepEqual(bridge.cliVersion, parsed ? {version: parsed} : {version: null, reason: 'version_unparsed'}, version);
    await cancel(claudeHost, bridge.dispatchId);
    assert.equal((await prepare(claudeHost, request('arc_planner'), {policy: passing})).decision, 'allow', `native with ${version}`);
  }
  const codexHost = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_planner: 'claude'}});
  for (const [version, parsed] of [['2.1.322 (Claude Code)', '2.1.322'], ['2.2.0', '2.2.0'], ['2.1.321', '2.1.321'], ['garbage', null]]) {
    await codexHost.cli('codex', {version: 'garbage'}); await codexHost.cli('claude', {version});
    const bridge = await prepare(codexHost, request('arc_planner'), {policy: passing});
    assert.equal(bridge.decision, 'allow', version);
    assert.ok(!codes(bridge).includes('permission_scope_unverified'), version);
    assert.deepEqual(bridge.cliVersion, parsed ? {version: parsed} : {version: null, reason: 'version_unparsed'}, version);
    await cancel(codexHost, bridge.dispatchId);
    assert.equal((await prepare(codexHost, request('arc_scouter'), {policy: passing})).decision, 'allow', `native with ${version}`);
  }
});

test('desktop environments hold environment_unverified until checklist passes', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const context = f.context({executionEnvironment: 'claude-desktop'});
  const held = await prepare(f, request('arc_planner'), {context});
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['environment_unverified']);
  const passed = await prepare(f, request('arc_planner'), {context, policy: policyWith({desktopChecklist: {'claude-desktop': true, 'codex-desktop': false}})});
  assert.equal(passed.decision, 'allow');
  assert.equal(passed.supportStatus, 'unverified');
});

test('gate results hold only the affected role, platform and host', async t => {
  // G1 fail: Claude bridge Implementer and Tester hold, other Claude bridge roles allow.
  const g1 = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_implementer: 'claude', arc_tester: 'claude', arc_planner: 'claude'}});
  await okClis(g1);
  const g1Policy = policyWith({gates: {G1: 'fail', G2: 'pass'}});
  for (const role of ['arc_implementer', 'arc_tester']) { const r = await prepare(g1, request(role), {policy: g1Policy}); assert.equal(r.decision, 'hold', role); assert.deepEqual(codes(r), ['permission_scope_unverified'], role); }
  assert.equal((await prepare(g1, request('arc_planner'), {policy: g1Policy})).decision, 'allow');
  // G2 fail with a Codex host: bridge hosts_sandbox_blocked, native allowed.
  const g2 = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_planner: 'claude'}});
  await okClis(g2);
  const g2Policy = policyWith({gates: {G1: 'pass', G2: 'fail'}});
  const blocked = await prepare(g2, request('arc_planner'), {policy: g2Policy});
  assert.equal(blocked.decision, 'hold');
  assert.deepEqual(codes(blocked), ['host_sandbox_blocked']);
  assert.equal((await prepare(g2, request('arc_scouter'), {policy: g2Policy})).decision, 'allow');
  // G2 fail does not affect a Claude host.
  const claudeHost = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(claudeHost);
  assert.equal((await prepare(claudeHost, request('arc_tester'), {policy: g2Policy})).decision, 'allow');
  // G4 fail: every Codex bridge role holds.
  const g4 = await createRoutingFixture(t, {roles: Object.fromEntries(['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer'].map(role => [role, 'codex']))});
  await okClis(g4);
  for (const role of ['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer']) {
    const r = await prepare(g4, request(role), {policy: policyWith({gates: {G4: 'fail'}})});
    assert.equal(r.decision, 'hold', role); assert.deepEqual(codes(r), ['permission_scope_unverified'], role);
  }
  // G3 fail and G5 wide are not hold reasons.
  const g35 = policyWith({gates: {G3: 'fail', G5: 'wide', G6: 'none'}});
  assert.equal((await prepare(claudeHost, request('arc_tester'), {policy: g35})).decision, 'allow');
});

test('duplicate requestId and duplicate non-terminal task-role are denied', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const first = await prepare(f, {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: 'r-1', taskId: 'T-1'});
  assert.equal(first.decision, 'allow');
  const sameRequest = await prepare(f, {role: 'arc_planner', requestId: 'r-1', taskId: 'T-9'});
  assert.equal(sameRequest.decision, 'deny');
  assert.deepEqual(codes(sameRequest), ['duplicate_dispatch']);
  const sameTaskRole = await prepare(f, {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: 'r-2', taskId: 'T-1'});
  assert.equal(sameTaskRole.decision, 'deny');
  assert.equal(sameTaskRole.dispatchId, null);
  assert.equal((await listLeases(f.claudeHome)).length, 1);
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, first.dispatchId)), state: 'completed'});
  assert.equal((await prepare(f, {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: 'r-3', taskId: 'T-1'})).decision, 'allow');
});

test('native and bridge concurrency comes from host limits.toml and unknown leases count', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex', arc_scouter: 'codex', arc_reviewer: 'codex'}, limits: {total: 100, concurrent: 2}});
  await okClis(f);
  const a = await prepare(f, request('arc_scouter'), {policy: policyWith()}), b = await prepare(f, request('arc_reviewer'), {policy: policyWith()});
  assert.equal(a.decision, 'allow'); assert.equal(b.decision, 'allow');
  let third = await prepare(f, request('arc_tester'), {policy: policyWith()});
  assert.equal(third.decision, 'hold');
  assert.deepEqual(codes(third), ['capacity_exhausted']);
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, a.dispatchId)), state: 'unknown'});
  third = await prepare(f, request('arc_tester'), {policy: policyWith()});
  assert.deepEqual(codes(third), ['capacity_exhausted']);
  const native = await prepare(f, request('arc_planner'), {policy: policyWith()});
  assert.equal(native.decision, 'hold');
  assert.deepEqual(codes(native), ['capacity_exhausted']);
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, a.dispatchId)), state: 'completed'});
  assert.equal((await prepare(f, request('arc_tester'), {policy: policyWith()})).decision, 'allow');

  await fs.writeFile(path.join(f.claudeHome, 'skills/arc/limits.toml'), 'version = 2\n');
  const broken = await prepare(f, request('arc_scouter'));
  assert.deepEqual(codes(broken), ['activation_unverified']);
});

const capacityNow = Date.parse('2026-06-30T00:00:00.000Z');
const capacityTime = age => new Date(capacityNow - age).toISOString();

async function capacityLease(f, dispatchId, extra = {}) {
  return createLease(f.claudeHome, {
    version: 1, dispatchId, workflowId: 'wf-other', taskId: dispatchId, requestId: `seed-${dispatchId}`,
    role: 'arc_planner', route: 'native', hostPlatform: 'claude', executionEnvironment: 'claude-cli',
    revision: f.revision, profileHash: null, argsDigest: null, state: 'reserved', supervisor: null,
    child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [],
    resultPath: null, segment: 0, nativeAgentId: null, createdAt: capacityTime(2 * DAY),
    updatedAt: capacityTime(DAY), ...extra,
  });
}

const finalGateNow = Date.parse('2026-12-02T10:00:00.000Z');
const gateTime = minutes => new Date(finalGateNow + minutes * 60000).toISOString();
const planGate = {
  kind: 'plan', depth: 'Planned', approvalRef: 'approved-fixture', head: 'a'.repeat(40),
  documents: [designGateDocument, {...approvedPlan, pendingSha256: null, status: 'ok'}],
};
const finalGate = {kind: 'tester', mode: 'final'};
const planImplementer = {role: 'arc_implementer', gate: planGate};

async function finalGateFixture(t, options) {
  const f = await createRoutingFixture(t, {limits: {total: 100, concurrent: 50}, ...options});
  await okClis(f);
  const seedLease = ({dispatchId, role = 'arc_tester', route = 'native', state = 'completed', gate = finalGate,
    createdAt = gateTime(-20), updatedAt = gateTime(-10), started = true, workflowId = 'wf-1', ...extra}) =>
    capacityLease(f, dispatchId, {
      role, route, state, workflowId, createdAt, updatedAt, targetPlatform: route === 'native' ? 'claude' : 'codex',
      nativeAgentId: started && route === 'native' ? 'agent-x' : null,
      supervisor: started && route === 'bridge' ? {pid: 1, startTime: 't'} : null,
      ...(gate === 'legacy'
        ? {version: 3, toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []}}
        : {version: 4, toolAccess: null, gate}),
      ...extra,
    });
  const review = extra => prepare(f, request('arc_reviewer', extra), {now: finalGateNow});
  return {f, seedLease, review};
}

const finalTester = (finalScope, extra = {}) => request('arc_tester', {mode: 'final', finalScope, ...extra});
const scopedFinal = finalScope => ({...finalGate, finalScope});

test('finalScope AC1 input rules', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {mode: _omit, ...noMode} = request('arc_tester', {finalScope: 'initial'});
  for (const [name, assignment, expected] of [
    ['final without finalScope', request('arc_tester', {mode: 'final'}), [['finalScope', 'missing', 'initial, shard, recheck']]],
    ...['full', null, 1, '', 'INITIAL'].map(value => [`final with ${JSON.stringify(value)}`, finalTester(value),
      [['finalScope', 'invalid_value', 'initial, shard, recheck']]]),
    ['task with finalScope', request('arc_tester', {mode: 'task', finalScope: 'initial'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['baseline with finalScope', request('arc_tester', {mode: 'baseline', finalScope: 'shard'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['reviewer with finalScope', request('arc_reviewer', {finalScope: 'initial'}), [['finalScope', 'not_allowed', 'arc_tester mode final only']]],
    ['tester without mode', noMode, [['mode', 'missing', 'task, final, baseline']]],
    ['tester invalid mode', request('arc_tester', {mode: 'full', finalScope: 'initial'}), [['mode', 'invalid_value', 'task, final, baseline']]],
  ]) {
    await t.test(name, async () => {
      const before = await leaseCount(f);
      const result = await prepare(f, assignment);
      assert.equal(result.decision, 'deny');
      assert.deepEqual(codes(result), ['invalid_request']);
      assert.deepEqual(invalidOf(result), expected);
      assert.equal(await leaseCount(f), before);
    });
  }
});

test('finalScope AC1 API accepts the finalScope key', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const input = {hostPlatform: 'claude', executionEnvironment: 'claude-cli', expectedRevision: f.revision};
  const denied = await runRequest(f, 'prepare-dispatch', {...input, ...request('arc_tester', {mode: 'task', finalScope: 'initial'})});
  assert.equal(denied.code, 2);
  assert.equal(denied.json.decision, 'deny');
  assert.deepEqual(invalidOf(denied.json), [['finalScope', 'not_allowed', 'arc_tester mode final only']]);
  const allowed = await runRequest(f, 'prepare-dispatch', {...input, ...finalTester('initial')});
  assert.equal(allowed.code, 0, allowed.stderr);
  assert.equal(allowed.json.decision, 'allow');
  assert.deepEqual(allowed.json.gate, scopedFinal('initial'));
});

test('finalScope AC5-AC9 allowed set in a plan workflow', async t => {
  const rows = [
    ['no final', [], {initial: 'allow', shard: 'initial', recheck: 'initial'}],
    ['initial cancelled before start', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'cancelled', started: false, createdAt: gateTime(-17), updatedAt: gateTime(-16)}],
      {initial: 'allow', shard: 'initial'}],
    ['initial failed after start', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'failed', createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'allow', shard: 'allow', recheck: 'initial, shard'}],
    ['initial running', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'running', createdAt: gateTime(-17), updatedAt: gateTime(-5)}],
      {initial: 'allow', shard: 'allow'}],
    ['initial completed', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'shard', shard: 'allow', recheck: 'shard'}],
    ['legacy final completed', [{dispatchId: 'i1', createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'shard', shard: 'allow'}],
    ['incident: fix after completed initial', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix', ...planImplementer, createdAt: gateTime(-9), updatedAt: gateTime(-5)}],
      {initial: 'recheck', shard: 'recheck', recheck: 'allow'}],
    ['second fix after recheck', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix1', ...planImplementer, createdAt: gateTime(-11), updatedAt: gateTime(-10)},
      {dispatchId: 'r1', gate: scopedFinal('recheck'), createdAt: gateTime(-9), updatedAt: gateTime(-8)},
      {dispatchId: 'fix2', ...planImplementer, createdAt: gateTime(-7), updatedAt: gateTime(-6)}],
      {initial: 'recheck', shard: 'recheck', recheck: 'allow'}],
    ['failed started initial then fix', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'failed', createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix', ...planImplementer, createdAt: gateTime(-9), updatedAt: gateTime(-5)}],
      {initial: 'recheck', recheck: 'allow'}],
    ['boundary L equals initial createdAt', [{dispatchId: 'i1', gate: scopedFinal('initial'), state: 'running', createdAt: gateTime(-18), updatedAt: gateTime(-5)}],
      {initial: 'allow', shard: 'allow', recheck: 'initial, shard'}],
    ['other workflow final Tester', [{dispatchId: 'o1', workflowId: 'wf-other', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)}],
      {initial: 'allow', shard: 'initial'}],
    ['other workflow Implementer', [{dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)},
      {dispatchId: 'fix', ...planImplementer, workflowId: 'wf-other', updatedAt: gateTime(-5)}],
      {shard: 'allow', recheck: 'shard'}],
  ];
  for (const [name, seeds, expectations] of rows) {
    await t.test(name, async t => {
      const {f, seedLease} = await finalGateFixture(t);
      await seedLease({dispatchId: 'impl', ...planImplementer, createdAt: gateTime(-30), updatedAt: gateTime(-18)});
      for (const seed of seeds) await seedLease(seed);
      for (const [scope, expected] of Object.entries(expectations)) {
        const before = await leaseCount(f);
        const result = await prepare(f, finalTester(scope), {now: finalGateNow});
        if (expected === 'allow') {
          assert.equal(result.decision, 'allow', `${scope} ${JSON.stringify(result.reasons)}`);
          assert.deepEqual(result.gate, scopedFinal(scope));
          assert.deepEqual(Object.keys(result.gate), ['kind', 'mode', 'finalScope']);
          const lease = await readLease(f.claudeHome, result.dispatchId);
          assert.deepEqual(lease.gate, result.gate);
          await writeLease(f.claudeHome, {...lease, state: 'cancelled'});
        } else {
          assert.equal(result.decision, 'hold', scope);
          assert.deepEqual(codes(result), ['final_scope_mismatch'], scope);
          assert.equal(result.dispatchId, null);
          assert.ok(result.reasons[0].releaseCondition.endsWith(` Allowed finalScope: ${expected}.`), scope);
          assert.equal(await leaseCount(f), before);
        }
      }
    });
  }
});

test('finalScope AC13 no plan workflow allows every value and records the gate', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  await seedLease({dispatchId: 'impl', role: 'arc_implementer', gate: {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'fixture'}, updatedAt: gateTime(-5)});
  await seedLease({dispatchId: 'i1', gate: scopedFinal('initial'), createdAt: gateTime(-17), updatedAt: gateTime(-12)});
  for (const scope of ['initial', 'shard', 'recheck']) {
    const result = await prepare(f, finalTester(scope), {now: finalGateNow});
    assert.equal(result.decision, 'allow', scope);
    assert.deepEqual(result.gate, scopedFinal(scope));
  }
});

async function loopFixture(t, {started = true, implementerGate = planGate} = {}) {
  const fx = await finalGateFixture(t);
  await fx.seedLease({dispatchId: 'impl', role: 'arc_implementer', gate: implementerGate, updatedAt: gateTime(-18)});
  await fx.seedLease({dispatchId: 'basis-final', gate: scopedFinal('initial'), createdAt: gateTime(-16), updatedAt: gateTime(-10)});
  await fx.seedLease({dispatchId: 'reviewer', role: 'arc_reviewer', route: 'bridge', gate: null, createdAt: gateTime(-9), updatedAt: gateTime(-8),
    started, state: started ? 'completed' : 'cancelled'});
  await fx.seedLease({dispatchId: 'fix', role: 'arc_implementer', gate: implementerGate, createdAt: gateTime(-7), updatedAt: gateTime(-2)});
  return fx;
}

test('final tester AC4 correction loop holds every finalScope', async t => {
  const {f} = await loopFixture(t);
  const before = await leaseCount(f);
  for (const [scope, expected] of [['initial', ['final_review_loop_active', 'final_scope_mismatch']],
    ['shard', ['final_review_loop_active', 'final_scope_mismatch']], ['recheck', ['final_review_loop_active']]]) {
    const result = await prepare(f, finalTester(scope), {now: finalGateNow});
    assert.equal(result.decision, 'hold', scope);
    assert.deepEqual(codes(result), expected, scope);
    assert.equal(result.dispatchId, null);
    assert.equal(await leaseCount(f), before);
    assert.ok(result.reasons[0].releaseCondition.endsWith(' Reviewer reviewer started after final Tester basis-final.'), scope);
  }
  const task = await prepare(f, request('arc_tester', {mode: 'task'}), {now: finalGateNow});
  assert.equal(task.decision, 'allow');
  assert.deepEqual(codes(task), []);
});

test('final tester AC4 unstarted reviewer or no plan does not hold for the loop', async t => {
  await t.test('unstarted reviewer', async t => {
    const {f} = await loopFixture(t, {started: false});
    const result = await prepare(f, finalTester('recheck'), {now: finalGateNow});
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  });
  await t.test('no plan workflow', async t => {
    const {f} = await loopFixture(t, {implementerGate: {kind: 'plan-omitted', depth: 'Scoped', omissionReason: 'fixture'}});
    for (const scope of ['initial', 'shard', 'recheck']) {
      const result = await prepare(f, finalTester(scope), {now: finalGateNow});
      assert.equal(result.decision, 'allow', scope);
    }
  });
});

async function secondRepository(f) {
  const cwd = path.join(f.base, 'repo-b');
  await fs.mkdir(cwd);
  childProcess.execFileSync('git', ['init', '-q'], {cwd});
  childProcess.execFileSync('git', ['-c', 'user.name=arc', '-c', 'user.email=arc@example.invalid', 'commit', '--allow-empty', '-qm', 'init'], {cwd});
  return {cwd, gitCommonDir: (await resolveWorktree(cwd)).gitCommonDir};
}

const repositoryRecordPath = (f, id) => path.join(dispatchDirectory(f.claudeHome), `${id}.repository`);
const recordOf = async (f, id) => JSON.parse(await fs.readFile(repositoryRecordPath(f, id), 'utf8'));
const countSuffix = async (f, suffix) =>
  (await fs.readdir(dispatchDirectory(f.claudeHome))).filter(name => !name.startsWith('.') && name.endsWith(suffix)).length;

test('repository scope R1 requestId reuse in another repository is allowed for native and bridge, live or terminal', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}, limits: {total: 100, concurrent: 10}});
  await okClis(f);
  const {gitCommonDir: repositoryA} = await resolveWorktree(f.cwd);
  const {cwd, gitCommonDir: repositoryB} = await secondRepository(f);
  for (const [route, role, extra] of [['native', 'arc_planner', {}], ['bridge', 'arc_tester', {mode: 'task'}]]) {
    for (const state of ['live', 'done']) {
      const requestId = `${state}-${role}`;
      const first = await prepare(f, request(role, {...extra, requestId}));
      assert.equal(first.decision, 'allow', JSON.stringify(first.reasons));
      const lease = await readLease(f.claudeHome, first.dispatchId);
      assert.equal(lease.route, route);
      if (state === 'done') await writeLease(f.claudeHome, {...lease, state: 'completed'});

      const second = await prepare(f, request(role, {...extra, requestId}), {context: f.context({cwd})});
      assert.equal(second.decision, 'allow', JSON.stringify(second.reasons));
      assert.equal((await recordOf(f, first.dispatchId)).repository, repositoryA);
      assert.equal((await recordOf(f, second.dispatchId)).repository, repositoryB);
    }
  }
});

test('repository scope R2 live task-role in another repository does not deny', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {cwd} = await secondRepository(f);
  const first = await prepare(f, {role: 'arc_planner', requestId: 'r2-a', taskId: 'T-R2'});
  assert.equal(first.decision, 'allow', JSON.stringify(first.reasons));
  const second = await prepare(f, {role: 'arc_planner', requestId: 'r2-b', taskId: 'T-R2'}, {context: f.context({cwd})});
  assert.equal(second.decision, 'allow', JSON.stringify(second.reasons));
});

test('repository scope R3 final review gate counts only same-repository leases', async t => {
  const {f, seedLease, review} = await finalGateFixture(t);
  const {gitCommonDir: repositoryA} = await resolveWorktree(f.cwd);
  const {cwd, gitCommonDir: repositoryB} = await secondRepository(f);
  await seedLease({dispatchId: 'a-impl', ...planImplementer});
  await writeRepositoryRecord(f.claudeHome, 'a-impl', {repository: repositoryA});
  const resultB = await prepare(f, request('arc_reviewer'), {now: finalGateNow, context: f.context({cwd})});
  assert.equal(resultB.decision, 'allow', JSON.stringify(resultB.reasons));
  assert.equal(resultB.finalTesterCheck.required, false);

  await seedLease({dispatchId: 'b-final', createdAt: gateTime(-8), updatedAt: gateTime(-7)});
  await writeRepositoryRecord(f.claudeHome, 'b-final', {repository: repositoryB});
  const resultA = await review();
  assert.equal(resultA.decision, 'hold');
  assert.deepEqual(codes(resultA), ['final_tester_required']);
});

test('repository scope R4 unobservedNative lists only same-repository leases', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  const {gitCommonDir: repositoryA} = await resolveWorktree(f.cwd);
  const {cwd} = await secondRepository(f);
  await seedLease({dispatchId: 'a-res', role: 'arc_planner', gate: null, state: 'reserved', started: false, taskId: 'T-R4'});
  await writeRepositoryRecord(f.claudeHome, 'a-res', {repository: repositoryA});
  const result = await prepare(f, {role: 'arc_planner', requestId: 'r4-b', taskId: 'T-R4'}, {
    now: finalGateNow, context: f.context({cwd}),
  });
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.unobservedNative, []);
  assert.ok(!codes(result).includes('prior_native_lease_unobserved'));
});

test('repository scope R5 legacy bridge lease with a foreign resultPath is separated', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  const {gitCommonDir} = await secondRepository(f);
  await seedLease({
    dispatchId: 'legacy-b', route: 'bridge', gate: null, role: 'arc_scouter', requestId: 'legacy-req',
    resultPath: path.join(gitCommonDir, 'arc', 'workflows', 'wf-1', 'dispatches', 'legacy-b', 'result.md'),
  });
  const result = await prepare(f, request('arc_planner', {requestId: 'legacy-req'}), {now: finalGateNow});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
});

test('repository scope R9 record is written and a failed record write holds without new files', async t => {
  skipRoot(t);
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {gitCommonDir: repository} = await resolveWorktree(f.cwd);
  const first = await prepare(f, request('arc_planner'));
  assert.equal(first.decision, 'allow', JSON.stringify(first.reasons));
  assert.deepEqual(await recordOf(f, first.dispatchId), {version: 1, dispatchId: first.dispatchId, repository});
  assert.equal((await fs.stat(repositoryRecordPath(f, first.dispatchId))).mode & 0o777, 0o600);

  const directory = dispatchDirectory(f.claudeHome);
  await fs.chmod(directory, 0o500);
  try {
    const leases = await countSuffix(f, '.json');
    const records = await countSuffix(f, '.repository');
    const second = await prepare(f, request('arc_planner'));
    assert.equal(second.decision, 'hold');
    assert.deepEqual(codes(second), ['host_sandbox_blocked']);
    assert.equal(second.dispatchId, null);
    assert.equal(await countSuffix(f, '.json'), leases);
    assert.equal(await countSuffix(f, '.repository'), records);
  } finally {
    await fs.chmod(directory, 0o700);
  }
});

test('repository scope G1 linked worktree shares the repository', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const cwd = path.join(f.base, 'a-wt');
  childProcess.execFileSync('git', ['worktree', 'add', '-q', cwd, '-b', 'wt'], {cwd: f.cwd});
  const context = f.context({cwd});
  const first = await prepare(f, {role: 'arc_planner', requestId: 'g1', taskId: 'T-G1'});
  assert.equal(first.decision, 'allow');
  const sameRequest = await prepare(f, request('arc_planner', {requestId: 'g1'}), {context});
  assert.equal(sameRequest.decision, 'deny');
  assert.deepEqual(codes(sameRequest), ['duplicate_dispatch']);
  const sameTask = await prepare(f, request('arc_planner', {taskId: 'T-G1'}), {context});
  assert.equal(sameTask.decision, 'deny');
  assert.equal(codes(sameTask)[0], 'duplicate_dispatch');
});

test('repository scope G2 legacy native lease without record still denies and can be cancelled', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  const {cwd} = await secondRepository(f);
  await seedLease({
    dispatchId: 'legacy-n', role: 'arc_planner', gate: null, state: 'reserved', started: false, requestId: 'legacy-n-req',
  });
  for (const worktree of [f.cwd, cwd]) {
    const result = await prepare(f, request('arc_planner', {requestId: 'legacy-n-req'}), {
      now: finalGateNow, context: f.context({cwd: worktree}),
    });
    assert.equal(result.decision, 'deny');
    assert.equal(codes(result)[0], 'duplicate_dispatch');
  }
  assert.equal((await cancelRoleDispatch({context: f.context(), dispatchId: 'legacy-n'})).decision, 'allow');
});

test('repository scope G3 non-Git cwd keeps workflow-wide duplicate check and writes no record', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const cwd = path.join(f.base, 'plain');
  await fs.mkdir(cwd);
  const context = f.context({cwd});
  const first = await prepare(f, request('arc_planner', {requestId: 'g3'}), {context});
  assert.equal(first.decision, 'allow');
  const second = await prepare(f, request('arc_planner', {requestId: 'g3'}), {context});
  assert.equal(second.decision, 'deny');
  assert.equal(await countSuffix(f, '.repository'), 0);
});

test('repository scope symlinked cwd resolves to the target repository', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {gitCommonDir: repositoryA} = await resolveWorktree(f.cwd);
  const {cwd} = await secondRepository(f);
  const link = path.join(f.base, 'link-a');
  await fs.symlink(f.cwd, link);
  const firstA = await prepare(f, {role: 'arc_planner', requestId: 'sym-a', taskId: 'T-SYM-A'});
  const firstB = await prepare(f, {role: 'arc_planner', requestId: 'sym-b', taskId: 'T-SYM-B'}, {context: f.context({cwd})});
  assert.equal(firstA.decision, 'allow');
  assert.equal(firstB.decision, 'allow');

  const context = f.context({cwd: link});
  const sameRepository = await prepare(f, request('arc_planner', {requestId: 'sym-a'}), {context});
  assert.equal(sameRepository.decision, 'deny');
  assert.deepEqual(codes(sameRepository), ['duplicate_dispatch']);
  const otherRepository = await prepare(f, request('arc_planner', {requestId: 'sym-b'}), {context});
  assert.equal(otherRepository.decision, 'allow', JSON.stringify(otherRepository.reasons));
  assert.equal((await recordOf(f, otherRepository.dispatchId)).repository, repositoryA);
});

test('repository scope corrupted record falls back to legacy rules', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const {cwd} = await secondRepository(f);
  const first = await prepare(f, request('arc_planner', {requestId: 'corrupt'}), {context: f.context({cwd})});
  assert.equal(first.decision, 'allow');
  await fs.writeFile(repositoryRecordPath(f, first.dispatchId), '{');
  const second = await prepare(f, request('arc_planner', {requestId: 'corrupt'}));
  assert.equal(second.decision, 'deny');
  assert.deepEqual(codes(second), ['duplicate_dispatch']);
});

test('unobservedNative lists reserved native leases without a start', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  const reserved = {role: 'arc_planner', gate: null, state: 'reserved', started: false};
  const expected = [];
  for (let index = 0; index < 23; index += 1) {
    const {dispatchId, role, taskId, createdAt} = await seedLease({
      ...reserved, dispatchId: `unused-${String(index).padStart(2, '0')}`, createdAt: gateTime(-20 - index),
    });
    expected.unshift({dispatchId, role, taskId, createdAt});
  }
  expected.length = 20;
  await seedLease({...reserved, dispatchId: 'foreign', workflowId: 'wf-other', createdAt: gateTime(-50)});
  await seedLease({...reserved, dispatchId: 'started', state: 'running', started: true, createdAt: gateTime(-50)});
  await seedLease({...reserved, dispatchId: 'bridge', route: 'bridge', createdAt: gateTime(-50)});
  await seedLease({...reserved, dispatchId: 'cancelled', state: 'cancelled', createdAt: gateTime(-50)});

  const result = await prepare(f, request('arc_planner'), {now: finalGateNow});
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.unobservedNative, expected);
});

test('duplicate caused by an unobserved native lease adds prior_native_lease_unobserved', async t => {
  const {f} = await finalGateFixture(t);
  const initial = request('arc_planner');
  const first = await prepare(f, initial, {now: finalGateNow});
  assert.equal(first.decision, 'allow');
  const duplicate = await prepare(f, request(initial.role, {taskId: initial.taskId}), {now: finalGateNow});
  assert.equal(duplicate.decision, 'deny');
  assert.deepEqual(codes(duplicate), ['duplicate_dispatch', 'prior_native_lease_unobserved']);
  assert.ok(duplicate.reasons[1].releaseCondition.endsWith(` Unobserved native dispatches: ${first.dispatchId}.`));

  const reused = await prepare(f, request(initial.role, {requestId: initial.requestId}), {now: finalGateNow});
  assert.equal(reused.decision, 'deny');
  assert.deepEqual(codes(reused), ['duplicate_dispatch']);
});

test('unstarted reviewer after a completed final is reported, not accepted as a correction loop', async t => {
  const {f, seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'prior-final', createdAt: gateTime(-20), updatedAt: gateTime(-15)});
  await seedLease({dispatchId: 'later-implementer', ...planImplementer, createdAt: gateTime(-10), updatedAt: gateTime(-5)});
  const reserved = {role: 'arc_reviewer', gate: null, state: 'reserved', started: false, updatedAt: gateTime(-12)};
  await seedLease({...reserved, dispatchId: 'before-final', createdAt: gateTime(-16)});
  const {dispatchId} = await seedLease({...reserved, dispatchId: 'at-final-completion', createdAt: gateTime(-15)});

  const held = await review();
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['final_tester_required', 'prior_native_lease_unobserved']);
  assert.equal(held.finalTesterCheck.correctionLoop, null);
  assert.ok(held.reasons[1].releaseCondition.endsWith(` Unobserved native dispatches: ${dispatchId}.`));

  const observation = {context: f.context(), dispatchId, now: finalGateNow};
  const started = await recordRoleObservation({...observation, event: 'started', nativeAgentId: 'reviewer-agent'});
  assert.equal(started.decision, 'allow');
  const completed = await recordRoleObservation({...observation, event: 'completed'});
  assert.equal(completed.decision, 'allow');
  const allowed = await review();
  assert.equal(allowed.decision, 'allow');
  assert.deepEqual(allowed.finalTesterCheck.correctionLoop, {reviewerDispatchId: dispatchId, finalTesterDispatchId: 'prior-final'});
});

test('prepare-dispatch API reports unobservedNative as an array', async t => {
  const {f} = await finalGateFixture(t);
  const result = await runRequest(f, 'prepare-dispatch', {
    hostPlatform: 'claude', executionEnvironment: 'claude-cli', role: 'arc_planner',
    expectedRevision: f.revision, requestId: 'cli-unobserved', taskId: 'cli-unobserved',
  });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.json.unobservedNative, []);
});

test('final gate AC-A1 reviewer mode stays invalid_request and reviewer without mode is accepted', async t => {
  const {review} = await finalGateFixture(t);
  const invalid = await review({mode: 'final'});
  assert.equal(invalid.decision, 'deny');
  assert.deepEqual(codes(invalid), ['invalid_request']);
  assert.equal(Object.hasOwn(invalid, 'finalTesterCheck'), false);
  assert.equal((await review()).decision, 'allow');
});

test('final gate AC-A2 other roles have no finalTesterCheck', async t => {
  const {f, seedLease} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  for (const role of ['arc_implementer', 'arc_tester', 'arc_planner']) {
    const result = await prepare(f, request(role), {now: finalGateNow});
    assert.equal(result.decision, 'allow', role);
    assert.equal(Object.hasOwn(result, 'finalTesterCheck'), false, role);
  }
});

test('final gate AC-A3 plan basis holds without a satisfying tester and allows with one', async t => {
  const {f, seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  const before = await leaseCount(f);
  const held = await review();
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['final_tester_required']);
  assert.deepEqual(held.finalTesterCheck, {
    required: true, basis: 'plan', lastImplementerAt: gateTime(-10), satisfiedBy: null,
    correctionLoop: null, active: [], finalTesters: [],
  });
  assert.equal(await leaseCount(f), before);
  await seedLease({dispatchId: 'on-boundary', createdAt: gateTime(-10), updatedAt: gateTime(-9)});
  const allowed = await review();
  assert.equal(allowed.decision, 'allow');
  assert.equal(allowed.finalTesterCheck.satisfiedBy, 'on-boundary');
});

test('final gate AC-A4 non-satisfying testers', async t => {
  for (const [name, options, isFinal] of [
    ['completed after resume but created before L', {createdAt: gateTime(-11), updatedAt: gateTime(-2)}, true],
    ['failed final', {state: 'failed'}, true],
    ['cancelled final', {state: 'cancelled'}, true],
    ['unknown final', {state: 'unknown'}, true],
    ['task Tester', {gate: {kind: 'tester', mode: 'task'}}, false],
    ['baseline Tester', {gate: {kind: 'tester', mode: 'baseline'}}, false],
    ['v3 Tester', {gate: 'legacy'}, false],
  ]) {
    await t.test(name, async t => {
      const {seedLease, review} = await finalGateFixture(t);
      await seedLease({dispatchId: 'plan-impl', ...planImplementer});
      const {dispatchId, state, createdAt} = await seedLease({
        dispatchId: 'candidate', createdAt: gateTime(-8), updatedAt: gateTime(-4), ...options,
      });
      const result = await review();
      assert.equal(result.decision, 'hold');
      assert.ok(codes(result).includes('final_tester_required'));
      assert.equal(result.finalTesterCheck.satisfiedBy, null);
      assert.deepEqual(result.finalTesterCheck.finalTesters, isFinal ? [{dispatchId, state, createdAt}] : []);
    });
  }
});

test('final gate AC-A4 failed final does not hold when another satisfying tester exists', async t => {
  const {seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  await seedLease({dispatchId: 'older-pass', createdAt: gateTime(-9), updatedAt: gateTime(-8)});
  await seedLease({dispatchId: 'latest-pass', createdAt: gateTime(-7), updatedAt: gateTime(-6)});
  await seedLease({dispatchId: 'failed', state: 'failed', createdAt: gateTime(-5), updatedAt: gateTime(-4)});
  const result = await review();
  assert.equal(result.decision, 'allow');
  assert.deepEqual(codes(result), []);
  assert.equal(result.finalTesterCheck.satisfiedBy, 'latest-pass');
});

test('final gate AC-A5 resumed implementer moves L; unstarted cancelled and auto-cancelled implementers are excluded', async t => {
  const {f, seedLease, review} = await finalGateFixture(t);
  const stale = await seedLease({
    dispatchId: 'stale-reservation', ...planImplementer, started: false, state: 'reserved',
    createdAt: gateTime(-1440), updatedAt: gateTime(-1440),
  });
  const cleaned = await review();
  assert.equal(cleaned.decision, 'hold');
  assert.deepEqual(cleaned.autoCancelled.map(item => item.dispatchId), [stale.dispatchId]);
  assert.equal((await readLease(f.claudeHome, stale.dispatchId)).state, 'cancelled');
  assert.equal(cleaned.finalTesterCheck.basis, 'plan');
  assert.equal(cleaned.finalTesterCheck.lastImplementerAt, null);
  assert.deepEqual(cleaned.finalTesterCheck.active, []);

  const previous = await seedLease({dispatchId: 'resumed-impl', ...planImplementer, route: 'bridge'});
  await seedLease({dispatchId: 'previous-final', createdAt: gateTime(-9), updatedAt: gateTime(-8)});
  await seedLease({...planImplementer, dispatchId: 'never-started', state: 'cancelled', started: false, updatedAt: gateTime(-1)});
  const allowed = await review();
  assert.equal(allowed.decision, 'allow');
  assert.equal(allowed.finalTesterCheck.lastImplementerAt, gateTime(-10));

  // Model the lease left at the end of a resumed segment.
  await writeLease(f.claudeHome, {...previous, segment: 1}, {now: Date.parse(gateTime(-2))});
  const held = await review();
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['final_tester_required', 'prior_native_lease_unobserved']);
  assert.equal(held.finalTesterCheck.lastImplementerAt, gateTime(-2));
});

test('final gate AC-A6 non-terminal implementer or tester holds final_review_dispatch_active', async t => {
  const {seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  await seedLease({dispatchId: 'passed', createdAt: gateTime(-8), updatedAt: gateTime(-7)});
  await seedLease({dispatchId: 'running-shard', state: 'running', route: 'bridge', updatedAt: gateTime(-6)});
  await seedLease({dispatchId: 'reserved-task', state: 'reserved', started: false, gate: {kind: 'tester', mode: 'task'}, updatedAt: gateTime(-5)});
  const result = await review();
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['final_review_dispatch_active']);
  const firstItems = [
    {dispatchId: 'running-shard', role: 'arc_tester', state: 'running'},
    {dispatchId: 'reserved-task', role: 'arc_tester', state: 'reserved'},
  ];
  assert.deepEqual(result.finalTesterCheck.active, firstItems);
  for (let index = 0; index < 23; index += 1) {
    await seedLease({dispatchId: `active-${index}`, ...planImplementer, state: 'running',
      createdAt: gateTime(-4), updatedAt: new Date(Date.parse(gateTime(-4)) + index).toISOString()});
  }
  const capped = await review();
  assert.equal(capped.finalTesterCheck.active.length, 20);
  assert.deepEqual(capped.finalTesterCheck.active.slice(0, 2), firstItems);
  assert.deepEqual(capped.finalTesterCheck.active.at(-1), {dispatchId: 'active-17', role: 'arc_implementer', state: 'running'});
});

test('final gate AC-A6 legacy arc_qa tester holds final_review_dispatch_active', async t => {
  const {f, seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  await seedLease({dispatchId: 'passed', createdAt: gateTime(-8), updatedAt: gateTime(-7)});
  const legacy = await capacityLease(f, 'legacy-tester', {workflowId: 'wf-1', role: 'arc_tester', state: 'running', nativeAgentId: 'legacy-agent'});
  await fs.writeFile(path.join(dispatchDirectory(f.claudeHome), 'legacy-tester.json'), JSON.stringify({...legacy, role: 'arc_qa'}));

  const result = await review();
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['final_review_dispatch_active']);
  assert.equal(result.finalTesterCheck.satisfiedBy, 'passed');
  assert.deepEqual(result.finalTesterCheck.active, [{dispatchId: 'legacy-tester', role: 'arc_tester', state: 'running'}]);
});

test('final gate AC-A7 plan-omitted, legacy and no-implementer are not required', async t => {
  for (const [basis, gate] of [['plan-omitted', {kind: 'plan-omitted', ...omittedPlan}], ['legacy', 'legacy'], ['no-implementer', null]]) {
    await t.test(basis, async t => {
      const {seedLease, review} = await finalGateFixture(t);
      if (gate) await seedLease({dispatchId: 'impl', role: 'arc_implementer', gate, state: 'running'});
      await seedLease({dispatchId: 'active-tester', state: 'running'});
      const result = await review();
      assert.equal(result.decision, 'allow');
      assert.deepEqual(codes(result), []);
      assert.deepEqual(result.finalTesterCheck, {required: false, basis});
    });
  }
});

test('final gate AC-A8 other workflows are ignored and native and bridge routes agree', async t => {
  for (const [route, platform] of [['native', 'claude'], ['bridge', 'codex']]) {
    await t.test(route, async t => {
      const {seedLease, review} = await finalGateFixture(t, {roles: {arc_reviewer: platform}});
      const workflowId = 'other';
      await seedLease({dispatchId: 'foreign-impl', ...planImplementer, workflowId, updatedAt: gateTime(-1)});
      await seedLease({dispatchId: 'foreign-active', workflowId, state: 'running'});
      await seedLease({dispatchId: 'foreign-final', workflowId, createdAt: gateTime(-3), updatedAt: gateTime(-2)});
      const empty = await review();
      assert.equal(empty.route, route);
      assert.equal(empty.decision, 'allow');
      assert.deepEqual(empty.finalTesterCheck, {required: false, basis: 'no-implementer'});
      await seedLease({dispatchId: 'local-impl', ...planImplementer});
      const held = await review();
      assert.equal(held.decision, 'hold');
      assert.deepEqual(codes(held), ['final_tester_required']);
      assert.equal(held.finalTesterCheck.lastImplementerAt, gateTime(-10));
      assert.deepEqual(held.finalTesterCheck.finalTesters, []);
      assert.deepEqual(held.finalTesterCheck.active, []);
      await seedLease({dispatchId: 'local-final', createdAt: gateTime(-8), updatedAt: gateTime(-7)});
      const allowed = await review();
      assert.equal(allowed.decision, 'allow');
      assert.equal(allowed.finalTesterCheck.satisfiedBy, 'local-final');
    });
  }
});

test('final gate AC-A9 joins capacity_exhausted and duplicate_dispatch; allowed reviewer lease is v5 with gate null', async t => {
  const {f, seedLease, review} = await finalGateFixture(t, {limits: {total: 100, concurrent: 1}});
  const reviewer = await review({requestId: 'existing-review'});
  assert.equal(reviewer.decision, 'allow');
  const lease = await readLease(f.claudeHome, reviewer.dispatchId);
  assert.equal(lease.version, 5);
  assert.equal(lease.gate, null);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  const held = await review();
  assert.equal(held.decision, 'hold');
  assert.deepEqual(new Set(codes(held)), new Set(['capacity_exhausted', 'final_tester_required']));
  const denied = await review({requestId: 'existing-review'});
  assert.equal(denied.decision, 'deny');
  assert.deepEqual(new Set(codes(denied)), new Set(['capacity_exhausted', 'final_tester_required', 'duplicate_dispatch']));
  assert.deepEqual(denied.finalTesterCheck, held.finalTesterCheck);
  assert.equal(await leaseCount(f), 2);
});

test('final gate AC-A10 correction loop', async t => {
  for (const [name, reviewerMinute, started, activeFix, expectedCodes, correctionLoop] of [
    ['started after the final completed', -9, true, false, [], true],
    ['created before the final completed', -13, true, false, ['final_tester_required'], false],
    ['cancelled before starting', -9, false, false, ['final_tester_required'], false],
    ['started after the final completed with an active fix', -9, true, true, ['final_review_dispatch_active'], true],
  ]) {
    await t.test(name, async t => {
      const {seedLease, review} = await finalGateFixture(t);
      await seedLease({dispatchId: 'initial-impl', ...planImplementer, updatedAt: gateTime(-18)});
      await seedLease({dispatchId: 'older-final', createdAt: gateTime(-17), updatedAt: gateTime(-12)});
      await seedLease({dispatchId: 'basis-final', createdAt: gateTime(-16), updatedAt: gateTime(-10)});
      if (correctionLoop) {
        await seedLease({dispatchId: 'earlier-reviewer', role: 'arc_reviewer', gate: null, createdAt: gateTime(-12), updatedAt: gateTime(-8)});
      }
      await seedLease({dispatchId: 'reviewer', role: 'arc_reviewer', route: 'bridge', gate: null,
        createdAt: gateTime(reviewerMinute), updatedAt: gateTime(-8), started, state: started ? 'completed' : 'cancelled'});
      await seedLease({dispatchId: 'fix', ...planImplementer, createdAt: gateTime(-7), updatedAt: gateTime(-2)});
      if (activeFix) await seedLease({dispatchId: 'active-fix', ...planImplementer, state: 'running', createdAt: gateTime(-1), updatedAt: gateTime(-1)});
      const result = await review();
      assert.equal(result.decision, expectedCodes.length === 0 ? 'allow' : 'hold');
      assert.deepEqual(codes(result), expectedCodes);
      assert.deepEqual(result.finalTesterCheck.correctionLoop, correctionLoop
        ? {reviewerDispatchId: 'reviewer', finalTesterDispatchId: 'basis-final'} : null);
      assert.equal(result.finalTesterCheck.satisfiedBy, null);
    });
  }
});

test('final gate L null accepts any completed final tester', async t => {
  const {seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'unstarted-plan', ...planImplementer, state: 'cancelled', started: false});
  await seedLease({dispatchId: 'older-final', createdAt: gateTime(-25), updatedAt: gateTime(-24)});
  const result = await review();
  assert.equal(result.decision, 'allow');
  assert.equal(result.finalTesterCheck.lastImplementerAt, null);
  assert.equal(result.finalTesterCheck.satisfiedBy, 'older-final');
});

test('final gate finalTesters sorted by createdAt descending and capped at 20', async t => {
  const {seedLease, review} = await finalGateFixture(t);
  await seedLease({dispatchId: 'plan-impl', ...planImplementer});
  const expected = [];
  for (let index = 0; index < 25; index += 1) {
    const {dispatchId, state, createdAt} = await seedLease({
      dispatchId: `final-${index}`, state: 'failed', createdAt: gateTime(-30 + index), updatedAt: gateTime(-4),
    });
    expected.unshift({dispatchId, state, createdAt});
  }
  const result = await review();
  assert.equal(result.decision, 'hold');
  assert.deepEqual(result.finalTesterCheck.finalTesters, expected.slice(0, 20));
});

test('AC11 native leases at limit hold native and bridge prepares with blockingDispatches', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_scouter: 'codex'}});
  await okClis(f);
  const items = [];
  for (let index = 0; index < 25; index += 1) {
    const {dispatchId, role, route, state, workflowId, updatedAt} = await capacityLease(f, `running-${index}`, {
      state: 'running', updatedAt: capacityTime(index),
    });
    items.unshift({dispatchId, role, route, state, workflowId, updatedAt, cleanupEligible: true});
    if (index !== 4 && index !== 24) continue;
    for (const role of ['arc_planner', 'arc_scouter']) {
      const result = await prepare(f, request(role), {now: capacityNow});
      assert.equal(result.decision, 'hold', role);
      assert.deepEqual(codes(result), ['capacity_exhausted']);
      assert.deepEqual(result.blockingDispatches, {total: index + 1, items: items.slice(0, 20)});
    }
  }
});

test('AC11 unreadable limits hold native with activation_unverified', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  await fs.unlink(path.join(f.claudeHome, 'skills/arc/limits.toml'));
  const result = await prepare(f, request('arc_planner'));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
});

test('AC16 stale reserved of other workflows are auto-cancelled before counting', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const native = await capacityLease(f, 'native-stale');
  const bridge = await capacityLease(f, 'bridge-stale', {route: 'bridge'});
  const kept = await Promise.all([
    capacityLease(f, 'fresh', {updatedAt: capacityTime(DAY - 1)}),
    capacityLease(f, 'started-native', {nativeAgentId: 'agent-1'}),
    capacityLease(f, 'started-bridge', {route: 'bridge', child: {pid: 123, startTime: 'recorded'}}),
    ...['starting', 'running', 'unknown'].map(state => capacityLease(f, state, {state})),
  ]);
  const result = await prepare(f, request('arc_planner'), {now: capacityNow});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['capacity_exhausted']);
  assert.equal(result.blockingDispatches.total, 6);
  assert.deepEqual(result.autoCancelled, [bridge, native].map(({dispatchId, role, route, workflowId, updatedAt}) => ({
    dispatchId, role, route, workflowId, updatedAt,
  })));
  for (const {dispatchId} of [bridge, native]) {
    const value = await readLease(f.claudeHome, dispatchId);
    assert.equal(value.state, 'cancelled');
    assert.equal(value.claims.terminal.source, 'stale-reserved-auto-cancel');
  }
  for (const value of kept) assert.deepEqual(await readLease(f.claudeHome, value.dispatchId), value);
});

test('prepare-dispatch auto-cancel stops stale native host services', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const lease = await capacityLease(f, 'prepare-stale-native');
  const directory = path.join(f.claudeHome, 'arc-role-dispatch-native', lease.dispatchId);
  await fs.mkdir(directory, {recursive: true, mode: 0o700});
  await fs.writeFile(path.join(directory, 'host-services.json'), JSON.stringify({services: [], pending: null}), {mode: 0o600});

  const result = await prepare(f, request('arc_planner'), {now: capacityNow});
  assert.deepEqual(result.autoCancelled?.map(({dispatchId}) => dispatchId), [lease.dispatchId]);
  assert.equal((await readLease(f.claudeHome, lease.dispatchId)).state, 'cancelled');
  assert.equal(JSON.parse(await fs.readFile(path.join(directory, 'record.json'), 'utf8')).hostServiceRecovery, 'warning');
});

test('AC16 stale reservation no longer counts as duplicate', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  await capacityLease(f, 'duplicate-stale', {workflowId: f.context().workflowId, taskId: 'shared-task'});
  const result = await prepare(f, request('arc_planner', {taskId: 'shared-task'}), {now: capacityNow});
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.autoCancelled.map(item => item.dispatchId), ['duplicate-stale']);
});

test('AC17 auto-cancel frees capacity in the same call', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_scouter: 'codex'}});
  await okClis(f);
  for (let index = 0; index < 5; index += 1) {
    await capacityLease(f, `mixed-${index}`, {state: index < 2 ? 'reserved' : 'running'});
  }
  const result = await prepare(f, request('arc_scouter'), {now: capacityNow});
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.autoCancelled.map(item => item.dispatchId), ['mixed-0', 'mixed-1']);
  assert.equal(result.blockingDispatches, undefined);
});

test('parallel prepares cancel a stale reservation exactly once', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  await capacityLease(f, 'parallel-stale');
  const options = {now: capacityNow, policy: policyWith({lockRetryMs: 15000})};
  const results = await Promise.all([prepare(f, request('arc_planner'), options), prepare(f, request('arc_planner'), options)]);
  assert.ok(results.every(result => result.decision === 'allow' && result.autoCancelFailed === undefined));
  assert.deepEqual(results.flatMap(result => result.autoCancelled ?? []).map(item => item.dispatchId), ['parallel-stale']);
});

test('auto-cancel aborts to activation_unverified on an unreadable lease', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const stale = await capacityLease(f, 'a-stale');
  await capacityLease(f, 'v4', {version: 4, targetPlatform: 'claude', toolAccess: null, gate: null, state: 'running'});
  const broken = path.join(dispatchDirectory(f.claudeHome), 'z-broken.json');
  await fs.writeFile(broken, '{nope');
  const result = await prepare(f, request('arc_planner'), {now: capacityNow});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.equal(result.autoCancelled, undefined);
  assert.deepEqual(await readLease(f.claudeHome, stale.dispatchId), stale);

  await fs.unlink(broken);
  const recovered = await prepare(f, request('arc_planner'), {now: capacityNow});
  assert.equal(recovered.decision, 'allow');
  assert.deepEqual(recovered.autoCancelled.map(item => item.dispatchId), [stale.dispatchId]);
});

test('AC12 mixed v1-v3 leases are counted', async t => {
  const f = await createRoutingFixture(t, {limits: {total: 100, concurrent: 3}});
  await okClis(f);
  await capacityLease(f, 'legacy-v1', {state: 'running'});
  await capacityLease(f, 'legacy-v2', {version: 2, targetPlatform: 'codex', route: 'bridge', state: 'unknown'});
  await capacityLease(f, 'legacy-v3', {version: 3, targetPlatform: 'claude', role: 'arc_tester', state: 'starting',
    toolAccess: {network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: []}});
  const result = await prepare(f, request('arc_planner'), {now: capacityNow});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['capacity_exhausted']);
  assert.equal(result.blockingDispatches.total, 3);
  assert.deepEqual(result.blockingDispatches.items.map(item => [item.dispatchId, item.cleanupEligible]), [
    ['legacy-v1', true], ['legacy-v2', false], ['legacy-v3', true],
  ]);
});

test('bridge creation per workflow is limited only by concurrency', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_scouter: 'codex'}, limits: {total: 5, concurrent: 2}});
  await okClis(f);
  for (let i = 0; i < 5; i++) {
    const result = await prepare(f, request('arc_scouter'));
    assert.equal(result.decision, 'allow');
    await writeLease(f.claudeHome, {...await readLease(f.claudeHome, result.dispatchId), state: 'completed'});
  }
  const first = await prepare(f, request('arc_scouter'));
  assert.equal(codes(first).includes('capacity_exhausted'), false);
  assert.equal(first.decision, 'allow');
  assert.equal((await prepare(f, request('arc_scouter'))).decision, 'allow');
  const over = await prepare(f, request('arc_scouter'));
  assert.equal(over.decision, 'hold');
  assert.deepEqual(codes(over), ['capacity_exhausted']);
});

test('allowedPaths validation', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex', arc_implementer: 'codex'}});
  await okClis(f);
  const deny = async assignment => { const r = await prepare(f, assignment); assert.equal(r.decision, 'deny', JSON.stringify(assignment)); assert.deepEqual(codes(r), ['invalid_request']); };
  await deny({role: 'arc_implementer', uiSurfaces: ['none'], planRef: omittedPlan, requestId: 'a1', taskId: 'a1'});
  for (const bad of [[], ['/abs/file'], ['../escape'], ['src/../../x'], [''], 'src/', [1]]) await deny({role: 'arc_implementer', uiSurfaces: ['none'], planRef: omittedPlan, requestId: 'a2', taskId: 'a2', allowedPaths: bad});
  await deny({role: 'arc_planner', requestId: 'a3', taskId: 'a3', allowedPaths: ['src/']});
  await deny({role: 'arc_scouter', requestId: 'a4', taskId: 'a4', allowedPaths: []});
  await deny({role: 'unknown_role', requestId: 'a5', taskId: 'a5'});
  await deny({role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: '', taskId: 'a6'});
  assert.equal((await prepare(f, {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: 'ok1', taskId: 'ok1'})).decision, 'allow');
  assert.equal((await prepare(f, {role: 'arc_tester', uiSurfaces: ['none'], mode: 'task', requestId: 'ok2', taskId: 'ok2', allowedPaths: ['tests/', 'lib/a.mjs']})).decision, 'allow');
  const bad = await prepareRoleDispatch({context: f.context({hostPlatform: 'claude', executionEnvironment: 'codex-cli'}), assignment: request('arc_planner'), expectedRevision: f.revision, policy: policyWith()});
  assert.equal(bad.decision, 'deny');
  assert.equal(await leaseCount(f), 2);
});

test('EACCES on dispatch directory or lock maps to host_sandbox_blocked', async t => {
  skipRoot(t);
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  await fs.mkdir(dispatchDirectory(f.claudeHome), {mode: 0o700});
  await fs.chmod(dispatchDirectory(f.claudeHome), 0o500);
  try {
    const dirResult = await prepare(f, request('arc_tester'), {policy: policyWith()});
    assert.equal(dirResult.decision, 'hold');
    assert.deepEqual(codes(dirResult), ['host_sandbox_blocked']);
  } finally { await fs.chmod(dispatchDirectory(f.claudeHome), 0o700); }
  await fs.chmod(dispatchDirectory(f.claudeHome), 0o700);
  await fs.chmod(f.claudeHome, 0o500);
  try {
    const lockResult = await prepare(f, request('arc_tester'), {policy: policyWith()});
    assert.equal(lockResult.decision, 'hold');
    assert.deepEqual(codes(lockResult), ['host_sandbox_blocked']);
  } finally { await fs.chmod(f.claudeHome, 0o700); }
});

const writeForeignLock = async f => { const lock = path.join(f.claudeHome, 'arc-role-platform-routing.lock'); await fs.writeFile(lock, JSON.stringify({version: 1, operationId: 'other-operation', pid: 1, createdAt: new Date().toISOString()}) + '\n', {mode: 0o600}); return lock; };

test('lock busy beyond retry window holds activation_unverified with residual lock path and keeps the lock file', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const lock = await writeForeignLock(f), started = Date.now();
  const result = await prepare(f, request('arc_tester'), {policy: policyWith({lockRetryMs: 300})});
  assert.ok(Date.now() - started >= 250);
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.deepEqual(result.residualPaths, [lock]);
  assert.ok((await fs.readFile(lock, 'utf8')).includes('other-operation'));
  assert.equal(await leaseCount(f), 0);
  const status = await routingStatus({context: f.context(), policy: policyWith({lockRetryMs: 100})});
  assert.equal(status.decision, 'hold');
  assert.deepEqual(status.residualPaths, [lock]);
});

test('lock released within retry window allows', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const lock = await writeForeignLock(f);
  setTimeout(() => fs.unlink(lock).catch(() => {}), 300);
  const result = await prepare(f, request('arc_tester'), {policy: policyWith({lockRetryMs: 2000})});
  assert.equal(result.decision, 'allow');
});

test('prune failure does not change the decision and old terminal leases are pruned under the lock', async t => {
  skipRoot(t);
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const now = Date.parse('2026-06-30T00:00:00.000Z');
  const old = {version: 1, dispatchId: 'old', workflowId: 'wf-0', taskId: 'T0', requestId: 'req-old', role: 'arc_tester', route: 'bridge', hostPlatform: 'claude', executionEnvironment: 'claude-cli', revision: 'rev-0', profileHash: 'sha256:' + 'b'.repeat(64), argsDigest: null, state: 'completed', supervisor: null, child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [], allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null, createdAt: new Date(now - 40 * DAY).toISOString(), updatedAt: new Date(now - 40 * DAY).toISOString()};
  await createLease(f.claudeHome, old);
  const pruned = await routingStatus({context: f.context(), now, policy: policyWith()});
  assert.deepEqual(pruned.pruned, {removed: 1, errors: 0});
  assert.equal(await readLease(f.claudeHome, 'old'), null);
  await createLease(f.claudeHome, old);
  await fs.chmod(dispatchDirectory(f.claudeHome), 0o500);
  t.after(() => fs.chmod(dispatchDirectory(f.claudeHome), 0o700).catch(() => {}));
  const status = await routingStatus({context: f.context(), now, policy: policyWith()});
  assert.equal(status.decision, 'allow');
  assert.deepEqual(status.pruned, {removed: 0, errors: 1});
  await f.cli('codex', {auth: 'unauthorized', version: 'codex-cli 0.167.0'});
  const held = await prepare(f, request('arc_tester'), {now});
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['Unauthorized']);
  await fs.chmod(dispatchDirectory(f.claudeHome), 0o700);
  const reallowed = await (async () => { await f.cli('codex', {version: 'codex-cli 0.167.0'}); return prepare(f, request('arc_tester'), {now}); })();
  assert.equal(reallowed.decision, 'allow');
  assert.equal(await readLease(f.claudeHome, 'old'), null);
});

test('existing dirty and untracked worktree files never affect pre-start decisions', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'tracked.txt'), 'one\n');
  const {spawnSync} = await import('node:child_process');
  spawnSync('git', ['add', 'tracked.txt'], {cwd: f.cwd}); spawnSync('git', ['commit', '-q', '-m', 'add'], {cwd: f.cwd});
  await fs.writeFile(path.join(f.cwd, 'tracked.txt'), 'two\n');
  await fs.writeFile(path.join(f.cwd, 'untracked.txt'), 'new\n');
  for (const role of ['arc_scouter', 'arc_reviewer']) assert.equal((await prepare(f, request(role))).decision, 'allow', role);
  assert.equal(await fs.readFile(path.join(f.cwd, 'tracked.txt'), 'utf8'), 'two\n');
});

const requestScript = `
  import fs from 'node:fs';
  import {executeWorkflowRequest} from ${JSON.stringify(new URL('../../lib/runtime/command.mjs', import.meta.url).href)};
  const request = JSON.parse(fs.readFileSync(0, 'utf8'));
  const {exitCode, result} = await executeWorkflowRequest(request);
  process.stdout.write(JSON.stringify(result) + '\\n');
  process.exitCode = exitCode;
`;

const runRequest = (f, command, input, {workflowId = 'wf-1'} = {}) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, ['--input-type=module', '-e', requestScript], {env: f.env, stdio: ['pipe', 'pipe', 'pipe']});
  let stdout = '', stderr = ''; const timer = setTimeout(() => child.kill('SIGKILL'), 30000);
  child.stdout.on('data', c => { stdout += c; }); child.stderr.on('data', c => { stderr += c; });
  child.on('error', reject);
  child.on('close', code => { clearTimeout(timer); resolve({code, stdout, stderr, json: stdout.trim() ? JSON.parse(stdout.trim().split('\n').at(-1)) : null}); });
  child.stdin.end(JSON.stringify({command, cwd: f.cwd, workflowId: workflowId ?? undefined, input}));
});

async function snapshotTree(directory) {
  const snapshot = [];
  for (const name of (await fs.readdir(directory)).sort()) {
    const file = path.join(directory, name);
    snapshot.push([name, (await fs.lstat(file)).isDirectory() ? await snapshotTree(file) : await fs.readFile(file)]);
  }
  return snapshot;
}

const invalidOf = result => (result.invalidFields ?? []).map(({field, problem, expected}) => [field, problem, expected]);
const textRule = '1 to 256 characters without control characters';
const docsRule = 'complete document set or omission for the depth', hashRule = 'sha256:<64 lowercase hex>';
const pathRule = 'non-empty list of worktree-relative paths', modeRule = 'task, final, baseline';

test('prepare-dispatch reports each invalid value', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_planner: 'codex'}});
  await okClis(f);
  const without = (role, key) => { const value = request(role); delete value[key]; return value; };
  const badHash = extra => ({planRef: planRef([{...approvedDesign, ...extra}, approvedPlan])});
  for (const [assignment, expected] of [
    [{...request('arc_planner'), role: 'bogus', toolAccess: 1}, [['role', 'invalid_value', 'arc_scouter, arc_architect, arc_planner, arc_implementer, arc_tester, arc_reviewer']]],
    [request('arc_planner', {requestId: ''}), [['requestId', 'invalid_value', textRule]]],
    [request('arc_planner', {taskId: ''}), [['taskId', 'invalid_value', textRule]]],
    [request('arc_planner', {toolAccess: 1}), [['toolAccess', 'invalid_value', 'toolAccess request allowed for this role']]],
    [without('arc_implementer', 'planRef'), [['planRef', 'missing', 'required for arc_implementer']]],
    [request('arc_implementer', badHash({approvedSha256: 'a'.repeat(64)})), [['planRef.documents[0].approvedSha256', 'invalid_value', hashRule]]],
    [request('arc_implementer', badHash({pendingSha256: 'x'})), [['planRef.documents[0].pendingSha256', 'invalid_value', hashRule]]],
    ...[null, 1, {depth: 'Planned', approvalRef: 'a', documents: 1}, {depth: 'Planned', approvalRef: 'a', documents: [null]}]
      .map(value => [request('arc_implementer', {planRef: value}), [['planRef', 'invalid_value', docsRule]]]),
    [request('arc_planner', {planRef: omittedPlan}), [['planRef', 'not_allowed', 'arc_implementer only']]],
    [without('arc_tester', 'mode'), [['mode', 'missing', modeRule]]],
    [request('arc_tester', {mode: 'x'}), [['mode', 'invalid_value', modeRule]]],
    [request('arc_reviewer', {mode: 'final'}), [['mode', 'not_allowed', 'arc_tester only']]],
    [without('arc_implementer', 'allowedPaths'), [['allowedPaths', 'missing', pathRule]]],
    [request('arc_implementer', {allowedPaths: []}), [['allowedPaths', 'invalid_value', pathRule]]],
    [request('arc_tester', {allowedPaths: ['/abs']}), [['allowedPaths', 'invalid_value', 'list of worktree-relative paths']]],
    [request('arc_planner', {allowedPaths: []}), [['allowedPaths', 'not_allowed', 'arc_implementer or arc_tester only']]],
  ]) {
    const result = await prepare(f, assignment);
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(invalidOf(result), expected, JSON.stringify(assignment));
  }
  for (const [overrides, expected] of [
    [{context: f.context({hostPlatform: 'bogus'})}, ['hostPlatform', 'invalid_value', 'registered host platform ID']],
    [{context: f.context({executionEnvironment: 'codex-cli'})}, ['executionEnvironment', 'invalid_value', 'execution environment of hostPlatform']],
    [{context: f.context({workflowId: ''})}, ['workflow', 'invalid_value', 'workflow ID']],
    [{expectedRevision: ''}, ['expectedRevision', 'invalid_value', textRule]],
  ]) {
    const result = await prepareRoleDispatch({context: f.context(), assignment: request('arc_planner'), expectedRevision: f.revision, ...overrides});
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(invalidOf(result), [expected]);
  }
  const {code, json} = await runRequest(f, 'prepare-dispatch', {hostPlatform: 'claude', executionEnvironment: 'claude-cli', role: 'arc_implementer', uiSurfaces: ['none'], nope: 1});
  assert.equal(code, 2);
  assert.deepEqual(codes(json), ['invalid_request']);
  assert.deepEqual(invalidOf(json), [
    ['expectedRevision', 'missing', 'required key'],
    ['requestId', 'missing', 'required key'],
    ['taskId', 'missing', 'required key'],
    ['nope', 'not_allowed', 'key not accepted by this command'],
    ['planRef', 'missing', 'required for arc_implementer'],
    ['allowedPaths', 'missing', pathRule],
  ]);
  assert.equal(await leaseCount(f), 0);
});

test('prepare-dispatch rejects policy and windowsSandbox keys', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const {code, json} = await runRequest(f, 'prepare-dispatch', {hostPlatform: 'claude', executionEnvironment: 'claude-cli',
    expectedRevision: f.revision, ...request('arc_tester'), policy: {gates: {GW1: 'pass', GW2: 'pass'}}, windowsSandbox: {osRelease: '10.0.26200'}});
  assert.equal(code, 2);
  assert.deepEqual(codes(json), ['invalid_request']);
  assert.deepEqual(invalidOf(json), ['policy', 'windowsSandbox'].map(key => [key, 'not_allowed', 'key not accepted by this command']));
  assert.equal(await leaseCount(f), 0);
});

test('prepare-dispatch rejects arc_qa without writes', async t => {
  const f = await legacyDispatchFixture(t);
  const {gitCommonDir} = await resolveWorktree(f.cwd);
  const workflows = path.join(gitCommonDir, 'arc', 'workflows');
  const workflow = path.join(workflows, 'wf-1');
  await fs.mkdir(workflow, {recursive: true});
  await fs.writeFile(path.join(workflow, 'state.json'), '{"revision":"untouched"}\n');
  const before = await snapshotTree(workflows);
  const beforeLeases = await snapshotTree(f.storeDir);
  for (const {hostPlatform} of legacyDispatchCases) {
    await t.test(hostPlatform, async () => {
      const input = {hostPlatform, executionEnvironment: hostPlatform + '-cli', role: 'arc_qa',
        expectedRevision: f.revision, requestId: 'old-request', taskId: 'old-task'};
      const {code, json, stderr} = await runRequest(f, 'prepare-dispatch', input);
      assert.deepEqual(await snapshotTree(workflows), before);
      assert.deepEqual(await snapshotTree(f.storeDir), beforeLeases);
      assert.equal(code, 2, stderr);
      assert.equal(json.decision, 'deny');
      assert.equal(json.dispatchId, null);
      assert.deepEqual(codes(json), ['legacy_role_arc_qa']);
      assert.equal(Object.hasOwn(json, 'invalidFields'), false);
    });
  }
  const dispatchId = 'legacy-store';
  const file = await f.seed({dispatchId, role: 'arc_qa', hostPlatform: 'claude', targetPlatform: 'codex'});
  const legacy = JSON.parse(await fs.readFile(file, 'utf8'));
  await assert.rejects(createLease(f.claudeHome, {...legacy, dispatchId: 'new-lease'}), /legacy dispatch role/);
  await assert.rejects(fs.access(path.join(f.storeDir, 'new-lease.json')), {code: 'ENOENT'});
});

test('workflow API maps allow/hold/deny to exit 0/3/2', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const base = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
  const status = await runRequest(f, 'routing-status', base);
  assert.equal(status.code, 0, status.stderr);
  assert.equal(status.json.workflowId, 'wf-1');
  assert.equal(status.json.revision, f.revision);
  assert.equal(await leaseCount(f), 0);
  const allow = await runRequest(f, 'prepare-dispatch', {...base, role: 'arc_planner', expectedRevision: f.revision, requestId: 'c1', taskId: 'c1'});
  assert.equal(allow.code, 0, allow.stderr);
  assert.equal(allow.json.decision, 'allow');
  assert.equal(allow.json.routeStatus, 'reserved');
  const duplicate = await runRequest(f, 'prepare-dispatch', {...base, role: 'arc_planner', expectedRevision: f.revision, requestId: 'c1', taskId: 'c2'});
  assert.equal(duplicate.code, 2);
  assert.deepEqual(codes(duplicate.json), ['duplicate_dispatch']);
  const unknownKey = await runRequest(f, 'prepare-dispatch', {...base, role: 'arc_planner', expectedRevision: f.revision, requestId: 'c3', taskId: 'c3', extra: 1});
  assert.equal(unknownKey.code, 2);
  assert.deepEqual(codes(unknownKey.json), ['invalid_request']);
  const missingKey = await runRequest(f, 'routing-status', {hostPlatform: 'claude'});
  assert.equal(missingKey.code, 2);
  const staleRevision = await runRequest(f, 'prepare-dispatch', {...base, role: 'arc_planner', expectedRevision: 'other', requestId: 'c4', taskId: 'c4'});
  assert.equal(staleRevision.code, 3);
  assert.deepEqual(codes(staleRevision.json), ['activation_unverified']);
});

test('routing-status runs without --workflow (AC1)', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const base = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
  const {code, json, stderr} = await runRequest(f, 'routing-status', base, {workflowId: null});
  assert.equal(code, 0, stderr);
  assert.equal(json.decision, 'allow');
  assert.ok(Object.hasOwn(json, 'workflowId'));
  assert.equal(json.workflowId, null);
  assert.equal(json.revision, f.revision);
  assert.equal(await leaseCount(f), 0);
});

test('prepare-dispatch requires --workflow (AC3)', async t => {
  const f = await createRoutingFixture(t);
  const request = {hostPlatform: 'claude', executionEnvironment: 'claude-cli', role: 'arc_planner',
    expectedRevision: f.revision, requestId: 'missing-workflow', taskId: 'prepare'};
  const {code, json} = await runRequest(f, 'prepare-dispatch', request, {workflowId: null});
  assert.equal(code, 2);
  assert.equal(json.decision, 'deny');
  assert.deepEqual(codes(json), ['invalid_request']);
  assert.deepEqual(invalidOf(json), [['workflow', 'missing', 'workflow ID']]);
  assert.equal(json.workflowId, null);
  assert.equal(await leaseCount(f), 0);
});

test('malformed --workflow is rejected for every routing command (AC3)', async t => {
  const f = await createRoutingFixture(t);
  for (const command of ['routing-status', 'cleanup-dispatches', 'prepare-dispatch', 'run-dispatch', 'observe', 'resume', 'cancel', 'start-host-service']) {
    const {code, json} = await runRequest(f, command, {}, {workflowId: '../x'});
    assert.equal(code, 2, command);
    assert.equal(json.decision, 'deny', command);
    assert.deepEqual(codes(json), ['invalid_request'], command);
    assert.deepEqual(invalidOf(json), [['workflow', 'invalid_value', 'workflow ID']], command);
    assert.equal(json.workflowId, null, command);
  }
});

test('observe option errors (AC4)', async t => {
  const f = await createRoutingFixture(t);
  const cwd = ['--cwd', f.cwd], stdin = ['--input', '-'];
  const cases = [
    [['--cwd', 'rel', ...stdin], ['cwd', 'invalid_value', 'absolute normalized path']],
    [stdin, ['cwd', 'missing', 'absolute normalized path']],
    [[...cwd, ...stdin, '--foo', 'v'], ['foo', 'not_allowed', 'option not accepted by this command']],
    [[...cwd, ...stdin, 'bar', 'v'], ['<unrecognized option>', 'not_allowed', 'option not accepted by this command']],
    [[...cwd, ...cwd, ...stdin], ['cwd', 'invalid_value', 'specified once']],
    [[...cwd, '--input'], ['input', 'missing', 'option value']],
    [[...cwd, '--input', 'file'], ['input', 'invalid_value', '-']],
  ];
  for (const [options, expected] of cases) {
    const label = options.join(' ');
    let stdout = '';
    const code = await runWorkflowCommand(['observe', '--workflow', 'wf-1', ...options], {
      input: '{}', env: {}, output: {write: chunk => { stdout += chunk; }},
    });
    const json = JSON.parse(stdout);
    assert.equal(code, 2, label);
    assert.deepEqual(codes(json), ['invalid_request'], label);
    assert.deepEqual(invalidOf(json), [expected], label);
  }
});

const toolAccessRequest = overrides => ({network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: [], ...overrides});

test('services preflight hold', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const service = 'browser-playwright-chromium';
  const original = childProcess.spawnSync;
  const probe = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    if (command === 'npm') {
      assert.deepEqual(args, ['root', '-g']);
      return {status: 0, stdout: f.base + '\n', stderr: ''};
    }
    return original(command, args, options);
  });
  const assignment = () => request('arc_tester', {toolAccess: toolAccessRequest({services: [service]})});
  const mechanism = `service.${service}`;
  const policy = policyWith({toolAccessGates: {
    ...TOOL_ACCESS_GATES, [mechanism]: {...TOOL_ACCESS_GATES[mechanism], codex: 'conditional'},
  }});
  const result = await prepare(f, assignment(), {policy});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['permission_scope_unverified']);
  assert.equal(probe.mock.calls.filter(call => call.arguments[0] === 'npm').length, 1);
  const defaultGate = await prepare(f, assignment());
  assert.equal(defaultGate.decision, 'hold');
  assert.deepEqual(codes(defaultGate), ['permission_scope_unverified']);
  assert.equal(probe.mock.calls.filter(call => call.arguments[0] === 'npm').length, 2);
  const firefox = await prepare(f, request('arc_tester', {
    toolAccess: toolAccessRequest({services: ['browser-playwright-firefox']}),
  }));
  assert.equal(firefox.decision, 'hold');
  assert.deepEqual(codes(firefox), ['permission_scope_unverified']);
  assert.equal(probe.mock.calls.filter(call => call.arguments[0] === 'npm').length, 2);
  assert.equal(await leaseCount(f), 0);
});

test('windows sandbox hold also reports the browser-cdp guidance', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const {WINDOWS_CDP_UNAVAILABLE_MESSAGE} = await import('../../lib/runtime/host-service.mjs');
  const held = toolAccess => prepareRoleDispatch({context: f.context(), expectedRevision: f.revision, policy: policyWith({gates: {GW1: 'unmeasured'}}),
    hostOs: 'win32', assignment: request('arc_tester', toolAccess === undefined ? {} : {toolAccess})});
  const plain = await held();
  assert.deepEqual(codes(plain), ['platform_sandbox_unmeasured']);
  assert.equal(Object.hasOwn(plain, 'toolAccess'), false);
  const result = await held(toolAccessRequest({services: ['browser-cdp']}));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(result.reasons, plain.reasons);
  assert.deepEqual(result.toolAccess, {conditions: [], unavailable: [
    {mechanism: 'service.browser-cdp', problem: 'isolation_unavailable', message: WINDOWS_CDP_UNAVAILABLE_MESSAGE},
  ]});
  for (const other of [toolAccessRequest({services: ['browser-playwright-chromium']}), toolAccessRequest()]) {
    assert.deepEqual(await held(other), plain);
  }
  for (const malformed of [null, 1, 'browser-cdp', {}, {services: 'browser-cdp'}, {services: null}]) {
    assert.equal(Object.hasOwn(await held(malformed), 'toolAccess'), false, JSON.stringify(malformed));
  }
  assert.equal(await leaseCount(f), 0);
});

test('bridge prepare-dispatch service hold reports toolAccess.unavailable', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const userHome = await fs.mkdtemp(path.join(f.base, 'empty-user-home-'));
  const runtimePlatforms = createPlatformRegistry(RUNTIME_PLATFORMS.map(platform =>
    platform.id === 'claude' ? {...platform, home: {...platform.home, resolve: () => f.claudeHome}} : platform));
  const result = await prepare(f, request('arc_tester', {
    toolAccess: toolAccessRequest({services: ['browser-playwright-chromium']}),
  }), {context: f.context({userHome, runtimePlatforms})});
  assert.equal(result.decision, 'hold');
  assert.deepEqual(result.reasons, [reason('permission_scope_unverified')]);
  assert.equal(await leaseCount(f), 0);
  assert.deepEqual(result.toolAccess?.conditions, []);
  assert.equal(result.toolAccess.unavailable.length, 1);
  const [unavailable] = result.toolAccess.unavailable;
  assert.equal(unavailable.mechanism, 'service.browser-playwright-chromium');
  const {PREFLIGHT_PROBLEMS} = await import('../../lib/runtime/host-service.mjs');
  assert.ok(PREFLIGHT_PROBLEMS.includes(unavailable.problem));
  assert.notEqual(unavailable.problem, 'user_home_unverified');
  for (const value of [userHome, '/', '1.6']) assert.equal(JSON.stringify(result.toolAccess).includes(value), false);
});

test('Codex profile mode holds when user config defines permissions.arc_bridge', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const configDir = path.join(f.cwd, '.codex');
  await fs.mkdir(configDir);
  const subdir = path.join(f.cwd, 'src');
  await fs.mkdir(subdir);
  const assignment = () => request('arc_tester', {toolAccess: toolAccessRequest({network: 'loopback'})});
  const paths = [path.join(f.codexHome, 'config.toml'), path.join(configDir, 'config.toml')];
  const original = await Promise.all(paths.map(file => fs.readFile(file).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  })));
  for (const [index, file] of paths.entries()) {
    await t.test(index === 0 ? 'Codex home config' : 'worktree config', async t => {
      t.after(async () => {
        if (original[index] === null) await fs.unlink(file);
        else await fs.writeFile(file, original[index]);
      });
      const conflict = index === 0 ? '[permissions.arc_bridge]\n' : 'permissions."arc_bridge".extends = ":workspace"\n';
      const context = f.context({cwd: index === 0 ? f.cwd : subdir});
      await fs.writeFile(file, '# [permissions.arc_bridge]\n');
      const reserved = await prepare(f, assignment(), {context});
      assert.equal(reserved.decision, 'allow', JSON.stringify(reserved.reasons));
      await fs.writeFile(file, conflict);
      const prepared = await prepare(f, assignment(), {context});
      assert.equal(prepared.decision, 'hold');
      assert.deepEqual(codes(prepared), ['permission_scope_unverified']);
      for (const definition of ['permissions = { arc_bridge = { extends = ":workspace" } }', "[permissions.'arc_bridge']",
        '[permissions]\nmarker = """\n[x]\n"""\narc_bridge = {}',
        '[permissions]\nmarker = [\n["x"]\n]\narc_bridge = {}',
        '[permissions]\nother = true\n[unrelated]\narc_bridge = {}',
        String.raw`[permissions."\x61rc_bridge"]`]) {
        await t.test(definition, async () => {
          await fs.writeFile(file, definition + '\n');
          const held = await prepare(f, assignment(), {context});
          if (held.decision === 'allow') await cancel(f, held.dispatchId);
          assert.equal(held.decision, 'hold');
          assert.deepEqual(codes(held), ['permission_scope_unverified']);
        });
      }
      await fs.writeFile(file, conflict);
      let started = false;
      const run = await runBridgeDispatch({context, dispatchId: reserved.dispatchId,
        brief: 'test preflight', policy: policyWith(), startSupervisor: async () => { started = true; }});
      assert.equal(started, false);
      assert.equal(run.decision, 'hold');
      assert.deepEqual(codes(run), ['permission_scope_unverified']);
      const sandbox = await prepare(f, request('arc_tester'), {context});
      assert.equal(sandbox.decision, 'allow', JSON.stringify(sandbox.reasons));
    });
  }
});

test('a config that names a dispatch profile holds', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  await fs.mkdir(path.join(f.cwd, '.codex'), {recursive: true});
  const name = 'arc_bridge_0123456789abcdef0123456789abcdef';
  const held = [`[permissions.${name}]`, `permissions."${name}".extends = ":workspace"`, `permissions = { ${name} = { extends = ":workspace" } }`,
    String.raw`[permissions."\u0061rc_bridge_0123456789abcdef0123456789abcde\U00000066"]`, `["permissions".'${name}'.filesystem]`,
    String.raw`[permissions."\x61rc_bridge_0123456789abcdef0123456789abcde\x66".filesystem]`, String.raw`["\x70ermissions".${name}]`,
    // Four closing quotes: the string ends with a quote, so the next "#" is a key and not a comment.
    `permissions = { x = { description = """b"""" }, "#" = {}, ${name} = {} }`, `permissions = { x = { description = '''b'''' }, '#' = {}, ${name} = {} }`];
  const allowed = [`# [permissions.${name}]`, '[permissions.arc_bridge_other]', `[permissions.${name}0]`, `[permissions.${name.slice(0, -1)}]`, `[permissions.my_${name}]`,
    String.raw`[permissions."\\x61rc_bridge_0123456789abcdef0123456789abcdef"]`, String.raw`[permissions.'\x61rc_bridge_0123456789abcdef0123456789abcdef']`];
  for (const file of [path.join(f.codexHome, 'config.toml'), path.join(f.cwd, '.codex', 'config.toml')]) {
    for (const [definitions, decision] of [[held, 'hold'], [allowed, 'allow']]) {
      for (const definition of definitions) {
        await fs.writeFile(file, definition + '\n');
        const result = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'loopback'})}));
        if (result.decision === 'allow') await cancel(f, result.dispatchId);
        assert.equal(result.decision, decision, `${file}: ${definition}`);
        assert.deepEqual(codes(result), decision === 'hold' ? ['permission_scope_unverified'] : [], definition);
      }
    }
    await fs.rm(file);
  }
});

test('Codex profile missing R1 protection holds dispatch before supervisor start', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const reserved = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'loopback'})}));
  assert.equal(reserved.decision, 'allow', JSON.stringify(reserved.reasons));

  const join = path.join;
  let omittedCodex = false;
  const joinMock = t.mock.method(path, 'join', (...parts) => {
    if (!omittedCodex && parts.length === 2 && parts[0] === f.cwd && parts[1] === '.codex') {
      // Collapse the builder's first two filesystem entries into one. The guard resolves both paths normally.
      omittedCodex = true;
      return join(f.cwd, '.git');
    }
    return join(...parts);
  });
  const startSupervisor = t.mock.fn(async () => ({pid: process.pid, startTime: 'fixture'}));
  const observeToolContext = t.mock.fn();
  let run;
  try {
    run = await runBridgeDispatch({context: f.context(), dispatchId: reserved.dispatchId,
      brief: 'check R1 protection', policy: policyWith(), startSupervisor, observeToolContext});
  } finally {
    joinMock.mock.restore();
  }
  assert.equal(omittedCodex, true);
  assert.equal(run.decision, 'hold');
  assert.deepEqual(codes(run), ['permission_scope_unverified']);
  assert.equal(startSupervisor.mock.callCount(), 0);
  assert.equal(observeToolContext.mock.callCount(), 0);
  const lease = await readLease(f.claudeHome, reserved.dispatchId);
  assert.equal(lease.state, 'reserved');
  assert.equal(lease.argsDigest, null);
});

test('prepare with toolAccess writes v5 normalized', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const assignment = request('arc_tester', {mode: 'task', toolAccess: toolAccessRequest({network: 'loopback', envPresets: ['polling', 'ci']})});
  const input = {hostPlatform: 'claude', executionEnvironment: 'claude-cli', expectedRevision: f.revision, ...assignment};
  // The command cannot take a fake sandbox check, so on a Windows host it would run the real one.
  const {code, json, stderr} = process.platform === 'win32' ? {code: 0, json: await prepareWindows(f, assignment)} : await runRequest(f, 'prepare-dispatch', input);
  assert.equal(code, 0, JSON.stringify(json) ?? stderr);
  assert.equal(json.decision, 'allow');
  assert.deepEqual(Object.keys(json.toolAccess), ['conditions']);
  const stored = await readLease(f.claudeHome, json.dispatchId);
  assert.equal(stored.version, 5);
  assert.equal(stored.targetPlatform, 'codex');
  assert.deepEqual(stored.toolAccess, toolAccessRequest({network: 'loopback', envPresets: ['ci', 'polling']}));
});

test('prepare holds toolchain preset when host path violates rule', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.base);
  const valid = path.join(root, 'gradle');
  const space = path.join(root, 'My Gradle');
  const protectedPath = path.join(f.userHome, '.ssh', 'gradle');
  const cliChild = path.join(f.codexHome, 'cache');
  const link = path.join(root, 'gradle-link');
  for (const dir of [valid, space, protectedPath, cliChild]) await fs.mkdir(dir, {recursive: true});
  await fs.symlink(valid, link, 'dir');
  const dispatch = value => prepare(f, request('arc_tester', {
    toolAccess: toolAccessRequest({network: 'loopback', envPresets: ['gradle']}),
  }), {context: f.context({env: value === undefined ? f.env : {...f.env, GRADLE_USER_HOME: value}})});
  for (const [name, value] of [
    ['relative', 'rel/g'],
    ['non-normalized', `${valid}/../gradle`],
    ['contains space', space],
    ['symlink', link],
    ['missing', path.join(root, 'missing')],
    ['missing default', undefined],
    ['user home', f.userHome],
    ['CLI home ancestor', root],
    ['CLI home descendant', cliChild],
    ['protected directory', protectedPath],
  ]) {
    await t.test(name, async () => {
      const result = await dispatch(value);
      assert.equal(result.decision, 'hold');
      assert.deepEqual(codes(result), ['permission_scope_unverified']);
    });
  }
  await t.test('valid env override takes precedence over absent default', async () => {
    await assert.rejects(fs.stat(path.join(f.userHome, '.gradle')), {code: 'ENOENT'});
    const result = await dispatch(valid);
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  });
});

test('prepare holds cargo when its shim host path violates a rule', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const cliChild = path.join(f.codexHome, 'cache');
  const forbiddenChar = path.join(f.base, 'Cargo Cache');
  const link = path.join(f.base, 'cargo-link');
  for (const dir of [cliChild, forbiddenChar]) await fs.mkdir(dir);
  await fs.symlink(forbiddenChar, link, 'dir');
  for (const [name, value] of [
    ['user home', f.userHome],
    ['CLI home descendant', cliChild],
    ['forbidden character', forbiddenChar],
    ['symlink', link],
  ]) {
    await t.test(name, async () => {
      const result = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({envPresets: ['cargo']})}), {
        context: f.context({env: {...f.env, CARGO_HOME: value}}),
      });
      assert.equal(result.decision, 'hold');
      assert.deepEqual(codes(result), ['permission_scope_unverified']);
    });
  }
  assert.equal(await leaseCount(f), 0);
});

test('prepare holds pnpm when present corepack host path violates rule', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.base);
  const valid = path.join(root, 'corepack');
  const link = path.join(root, 'corepack-link');
  await fs.mkdir(valid);
  await fs.symlink(valid, link, 'dir');
  const policy = policyWith({toolAccessGates: {...TOOL_ACCESS_GATES, 'env.pnpm': {codex: 'conditional'}}});
  const dispatch = value => prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({envPresets: ['pnpm']})}), {
    policy, context: f.context({env: {...f.env, COREPACK_HOME: value}}),
  });
  const held = await dispatch(link);
  const allowed = await dispatch(path.join(root, 'absent'));
  assert.equal(held.decision, 'hold');
  assert.deepEqual(codes(held), ['permission_scope_unverified']);
  assert.equal(allowed.decision, 'allow');
  assert.deepEqual(codes(allowed), []);
});

test('bridge Tester gets the loopback default in task, final and baseline modes', async t => {
  const {DEFAULT_TOOL_ACCESS} = await import('../../lib/runtime/tool-access.mjs');
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_tester: 'claude'}});
  await okClis(f);
  for (const mode of ['task', 'final', 'baseline']) {
    await t.test(mode, async () => {
      const result = await prepare(f, request('arc_tester', {mode, ...(mode === 'final' ? {finalScope: 'initial'} : {})}));
      assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      assert.deepEqual(result.toolAccessDefault, {applied: true, access: DEFAULT_TOOL_ACCESS});
      assert.deepEqual(result.toolAccess, {conditions: []});
      assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, DEFAULT_TOOL_ACCESS);
    });
  }
});

test('codex bridge Tester default reports the codexProfile condition', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const result = await prepare(f, request('arc_tester'));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal(result.toolAccessDefault?.applied, true);
  assert.ok(result.toolAccess.conditions.some(({mechanism}) => mechanism === 'codexProfile'));
});

test('default that cannot apply proceeds and reports the reason', async t => {
  for (const platform of ['codex', 'gemini', 'grok', 'claude']) {
    await t.test(platform === 'claude' ? 'native' : platform, async t => {
      const runtimePlatforms = createPlatformRegistry(DEFAULT_PLATFORM_REGISTRY.platforms.map(descriptor =>
        descriptor.id === platform && ['gemini', 'grok'].includes(platform)
          ? {...descriptor, capabilities: Object.fromEntries(Object.keys(descriptor.capabilities).map(key => [key, {state: 'verified'}]))}
          : descriptor));
      const f = await createRoutingFixture(t, {roles: {arc_tester: platform === 'codex' ? 'codex' : 'claude'}, runtimePlatforms});
      await okClis(f);
      if (platform === 'codex') {
        await fs.writeFile(path.join(f.codexHome, 'config.toml'), '[permissions.arc_bridge]\n');
      } else if (['gemini', 'grok'].includes(platform)) {
        const targetHome = path.join(f.userHome, '.' + platform);
        const markerFile = 'arc-role-platform-routing.prepared.json';
        const config = {...f.config, platforms: [...f.config.platforms, platform],
          roles: {...f.config.roles, arc_tester: {platform, model: platform + '-test', effort: 'default'}}};
        const bytes = JSON.stringify(config);
        const configHash = planHash(bytes);
        await fs.writeFile(f.activePath, bytes);
        const [claudeMarker, codexMarker] = await Promise.all([f.claudeHome, f.codexHome].map(async home =>
          JSON.parse(await fs.readFile(path.join(home, markerFile), 'utf8'))));
        const {arc_tester, ...claudeProfiles} = claudeMarker.profiles;
        await fs.mkdir(path.join(targetHome, 'agents'), {recursive: true});
        await fs.cp(path.join(f.claudeHome, 'skills'), path.join(targetHome, 'skills'), {recursive: true});
        const profile = 'agents/' + routingProfileFile(runtimePlatforms.getPlatform(platform), 'arc_tester');
        const profileBytes = await fs.readFile(path.join(f.claudeHome, arc_tester.path));
        await fs.writeFile(path.join(targetHome, profile), profileBytes);
        await Promise.all([
          fs.writeFile(path.join(f.claudeHome, markerFile), JSON.stringify({...claudeMarker, configHash, profiles: claudeProfiles})),
          fs.writeFile(path.join(f.codexHome, markerFile), JSON.stringify({...codexMarker, configHash})),
          fs.writeFile(path.join(targetHome, markerFile), JSON.stringify({...claudeMarker, configHash, platform, targetHome,
            profiles: {arc_tester: {path: profile, hash: arc_tester.hash}}})),
        ]);
        await f.cli(platform, {version: '1.0.89'});
      }
      const result = await prepare(f, request('arc_tester'), {policy: policyWith({gates: {GG1: 'pass'}})});
      assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      assert.deepEqual(result.toolAccessDefault, {applied: false,
        reason: platform === 'claude' ? 'route_native' : 'permission_scope_unverified'});
      assert.equal((await readLease(f.claudeHome, result.dispatchId)).toolAccess, null);
    });
  }
});

test('explicit toolAccess replaces the default', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const toolAccess = toolAccessRequest();
  const result = await prepare(f, request('arc_tester', {toolAccess}));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessDefault, {applied: false, reason: 'explicit_request'});
  assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, toolAccess);
});

test('toolchain default bridge Implementer gets loopback without markers', async t => {
  const {DEFAULT_TOOL_ACCESS} = await import('../../lib/runtime/tool-access.mjs');
  for (const platform of ['codex', 'claude']) {
    await t.test(platform, async t => {
      const f = await createRoutingFixture(t, {
        ...(platform === 'claude' ? {hostPlatform: 'codex'} : {}), roles: {arc_implementer: platform},
      });
      await okClis(f);
      const result = await prepare(f, request('arc_implementer'));
      assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      assert.deepEqual(result.toolAccessDefault, {applied: true, access: DEFAULT_TOOL_ACCESS});
      assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, DEFAULT_TOOL_ACCESS);
      if (platform === 'codex') {
        assert.ok(result.toolAccess.conditions.some(({mechanism}) => mechanism === 'codexProfile'));
      } else {
        assert.deepEqual(result.toolAccess, {conditions: []});
      }
      assert.equal(Object.hasOwn(result, 'toolAccessSuggestion'), false);
    });
  }
});

test('toolchain default go and uv markers join the Implementer and Tester default', async t => {
  for (const role of ['arc_implementer', 'arc_tester']) {
    await t.test(role, async t => {
      const f = await createRoutingFixture(t, {roles: {[role]: 'codex'}});
      await okClis(f);
      await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
      await fs.writeFile(path.join(f.cwd, 'uv.lock'), '');
      const result = await prepare(f, request(role));
      const access = toolAccessRequest({network: 'loopback', envPresets: ['go', 'uv']});
      assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      assert.deepEqual(result.toolAccessDefault, {applied: true, access});
      assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, access);
      assert.match(result.toolAccess.conditions.find(({mechanism}) => mechanism === 'env.go').condition,
        /^all modules must already be in the host module cache/);
      assert.ok(result.toolAccess.conditions.some(({mechanism}) => mechanism === 'env.uv'));
      assert.equal(Object.hasOwn(result, 'toolAccessSuggestion'), false);
    });
  }
});

test('toolchain default gradle is dropped without a host gradle directory and kept with one', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'gradlew'), '');
  const without = await prepare(f, request('arc_implementer'));
  assert.equal(without.decision, 'allow', JSON.stringify(without.reasons));
  assert.deepEqual(without.toolAccessDefault, {applied: true, access: toolAccessRequest({network: 'loopback'})});
  assert.deepEqual(without.toolAccessSuggestion.missingEnvPresets, ['gradle']);

  const gradle = path.join(await fs.realpath(f.base), 'gradle');
  await fs.mkdir(gradle);
  f.env.GRADLE_USER_HOME = gradle;
  const withGradle = await prepare(f, request('arc_implementer'));
  assert.equal(withGradle.decision, 'allow', JSON.stringify(withGradle.reasons));
  assert.deepEqual(withGradle.toolAccessDefault, {
    applied: true, access: toolAccessRequest({network: 'loopback', envPresets: ['gradle']}),
  });
  assert.ok(withGradle.toolAccess.conditions.some(({mechanism}) => mechanism === 'env.gradle'));
  assert.equal(Object.hasOwn(withGradle, 'toolAccessSuggestion'), false);
});

test('toolchain default dotnet stays out of the default and in the suggestion', async t => {
  const {DEFAULT_TOOL_ACCESS} = await import('../../lib/runtime/tool-access.mjs');
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'App.csproj'), '');
  const result = await prepare(f, request('arc_implementer'));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessDefault, {applied: true, access: DEFAULT_TOOL_ACCESS});
  assert.deepEqual(result.toolAccessSuggestion, {
    markers: [{path: 'App.csproj', envPreset: 'dotnet'}], missingEnvPresets: ['dotnet'],
    toolAccess: toolAccessRequest({network: 'loopback', envPresets: ['dotnet']}), unavailable: [],
  });
});

test('toolchain default held gate drops the preset into unavailable', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
  const policy = policyWith({toolAccessGates: {...TOOL_ACCESS_GATES, 'env.go': {codex: 'held'}}});
  const result = await prepare(f, request('arc_implementer'), {policy});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessDefault, {applied: true, access: toolAccessRequest({network: 'loopback'})});
  assert.deepEqual(result.toolAccessSuggestion, {
    markers: [{path: 'go.mod', envPreset: 'go'}], missingEnvPresets: [],
    toolAccess: null, unavailable: [{envPreset: 'go', gate: 'held'}],
  });
});

test('toolchain default Implementer without loopback proceeds and reports the reason', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
  await fs.writeFile(path.join(f.codexHome, 'config.toml'), '[permissions.arc_bridge]\n');
  const result = await prepare(f, request('arc_implementer'));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessDefault, {applied: false, reason: 'permission_scope_unverified'});
  assert.equal((await readLease(f.claudeHome, result.dispatchId)).toolAccess, null);
  assert.equal(Object.hasOwn(result, 'toolAccess'), false);
});

test('toolchain default explicit Implementer toolAccess replaces the default', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
  for (const toolAccess of [toolAccessRequest(), toolAccessRequest({network: 'loopback', envPresets: ['ci']})]) {
    await t.test(toolAccess.network ?? 'null network', async () => {
      const result = await prepare(f, request('arc_implementer', {toolAccess}));
      assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      assert.deepEqual(result.toolAccessDefault, {applied: false, reason: 'explicit_request'});
      assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, toolAccess);
      assert.deepEqual(result.toolAccessSuggestion.missingEnvPresets, ['go']);
    });
  }
});

test('toolchain default native Implementer reports route_native', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'claude'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
  const result = await prepare(f, request('arc_implementer'));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessDefault, {applied: false, reason: 'route_native'});
  assert.equal((await readLease(f.claudeHome, result.dispatchId)).toolAccess, null);
});

test('toolchain default Reviewer gets no default field', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_reviewer: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.cwd, 'go.mod'), '');
  const result = await prepare(f, request('arc_reviewer'));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal(Object.hasOwn(result, 'toolAccessDefault'), false);
  assert.equal(Object.hasOwn(result, 'toolAccessSuggestion'), false);
});

test('prepare without toolAccess writes v5 toolAccess null when the default cannot apply', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(f.codexHome, 'config.toml'), '[permissions.arc_bridge]\n');
  const result = await prepare(f, request('arc_tester', {mode: 'task'}));
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.toolAccessDefault, {applied: false, reason: 'permission_scope_unverified'});
  assert.equal(Object.hasOwn(result, 'toolAccess'), false);
  const stored = await readLease(f.claudeHome, result.dispatchId);
  assert.equal(stored.version, 5);
  assert.equal(stored.toolAccess, null);
  assert.deepEqual(Object.keys(stored), [
    'version', 'targetPlatform', 'dispatchId', 'workflowId', 'taskId', 'requestId', 'role', 'route',
    'hostPlatform', 'executionEnvironment', 'revision', 'profileHash', 'argsDigest', 'state', 'supervisor',
    'child', 'sessionId', 'timeoutMinutes', 'claims', 'reasons', 'allowedPaths', 'resultPath', 'segment',
    'nativeAgentId', 'createdAt', 'updatedAt', 'toolAccess', 'gate', 'ui',
  ]);
});

test('read role toolAccess is denied invalid_request', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const result = await prepare(f, request('arc_planner', {toolAccess: toolAccessRequest()}));
  assert.equal(result.decision, 'deny');
  assert.deepEqual(codes(result), ['invalid_request']);
  assert.equal(await leaseCount(f), 0);
});

const chromiumService = 'browser-playwright-chromium';
const chromiumMechanism = `service.${chromiumService}`;

async function withNativeChromiumFixture(t, {browser}, check) {
  try {
    await fs.access(SANDBOX_EXEC, constants.X_OK);
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
    t.skip('unverified (sandbox): sandbox-exec X_OK returned ' + error.code);
    return;
  }
  const f = await createRoutingFixture(t);
  await okClis(f);
  const globalRoot = path.join(f.base, 'global');
  const packageDir = path.join(globalRoot, 'playwright');
  await fs.mkdir(packageDir, {recursive: true});
  await fs.writeFile(path.join(packageDir, 'package.json'), '{"name":"playwright","version":"1.65.2"}');
  const quotedRoot = "'" + globalRoot.replaceAll("'", "'\\''") + "'";
  await fs.writeFile(path.join(f.binDir, 'npm'), "#!/bin/sh\nprintf '%s\\n' " + quotedRoot + "\n", {mode: 0o755});

  if (browser) {
    const executable = path.join(f.userHome, 'Library/Caches/ms-playwright', PLAYWRIGHT_CHROMIUM_EXECUTABLE);
    await fs.mkdir(path.dirname(executable), {recursive: true});
    await fs.writeFile(executable, '', {mode: 0o755});
  }

  const originalPath = process.env.PATH;
  process.env.PATH = originalPath === undefined ? f.binDir : f.binDir + path.delimiter + originalPath;
  try {
    await check(f);
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  }
}

test('native prepare-dispatch allows exactly the chromium service request', async t => {
  await withNativeChromiumFixture(t, {browser: true}, async f => {
    const access = toolAccessRequest({services: [chromiumService]});
    const result = await prepare(f, request('arc_tester', {toolAccess: access}));
    assert.equal(result.route, 'native');
    assert.equal(result.decision, 'allow');
    const {NATIVE_CLIENT_CONDITION} = await import('../../lib/runtime/tool-access.mjs');
    assert.deepEqual(result.toolAccess, {conditions: [
      {mechanism: chromiumMechanism, condition: TOOL_ACCESS_CONDITIONS[chromiumMechanism].claude},
      {mechanism: 'route.native', condition: NATIVE_CLIENT_CONDITION},
    ]});
    assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).toolAccess, access);
  });
});

test('native prepare-dispatch rejects other toolAccess', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  for (const access of [
    toolAccessRequest(),
    toolAccessRequest({network: 'loopback', services: [chromiumService]}),
    toolAccessRequest({services: [chromiumService, 'browser-cdp']}),
  ]) {
    const result = await prepare(f, request('arc_tester', {toolAccess: access}));
    assert.equal(result.route, 'native');
    assert.equal(result.decision, 'hold');
    assert.deepEqual(result.reasons, [reason('permission_scope_unverified')]);
    assert.equal(result.toolAccess, undefined);
  }
  assert.equal(await leaseCount(f), 0);
});

test('native prepare-dispatch service hold reports toolAccess.unavailable', async t => {
  await withNativeChromiumFixture(t, {browser: false}, async f => {
    const result = await prepare(f, request('arc_tester', {
      toolAccess: toolAccessRequest({services: [chromiumService]}),
    }));
    assert.equal(result.route, 'native');
    assert.equal(result.decision, 'hold');
    assert.deepEqual(result.reasons, [reason('permission_scope_unverified')]);
    assert.deepEqual(result.toolAccess, {
      conditions: [],
      unavailable: [{mechanism: chromiumMechanism, problem: 'browser_missing'}],
    });
    for (const value of [f.userHome, '/', '1.65.2']) assert.equal(JSON.stringify(result.toolAccess).includes(value), false);
    assert.equal(await leaseCount(f), 0);
  });
});

test('full network is held', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const result = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'full'})}));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['permission_scope_unverified']);
  assert.equal(await leaseCount(f), 0);
});

test('conditional grant is reported in result.toolAccess.conditions', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const result = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'domains', domains: ['example.com']})}));
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.toolAccess?.conditions.map(({mechanism}) => mechanism), ['codexProfile', 'network.domains']);
  assert.equal(result.toolAccess.conditions.find(({mechanism}) => mechanism === 'network.domains').condition,
    TOOL_ACCESS_CONDITIONS['network.domains'].codex);
});

test('Codex domains prepare holds when either config defines a shell environment exclude', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const projectConfig = path.join(f.cwd, '.codex');
  await fs.mkdir(projectConfig);
  const domains = () => request('arc_tester', {toolAccess: toolAccessRequest({network: 'domains', domains: ['example.com']})});
  for (const [name, filename, config] of [
    ['user table', path.join(f.codexHome, 'config.toml'), '[shell_environment_policy]\nexclude = ["SECRET_*"]\n'],
    ['project inline table', path.join(projectConfig, 'config.toml'), "shell_environment_policy = { 'exclude' = [] }\n"],
    ['project dotted key', path.join(projectConfig, 'config.toml'), 'shell_environment_policy."excl\\u0075de" = []\n'],
    ['project hex escape', path.join(projectConfig, 'config.toml'), 'shell_environment_policy."e\\x78clude" = []\n'],
    ['user multiline string', path.join(f.codexHome, 'config.toml'), '[shell_environment_policy]\nmarker = """\n[x]\n"""\nexclude = []\n'],
    ['project multiline array', path.join(projectConfig, 'config.toml'), '[shell_environment_policy]\nmarker = [\n["x"]\n]\nexclude = []\n'],
  ]) {
    await t.test(name, async t => {
      const original = await fs.readFile(filename).catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      t.after(() => original === null ? fs.unlink(filename) : fs.writeFile(filename, original));
      await fs.writeFile(filename, config);
      const held = await prepare(f, domains());
      if (held.decision === 'allow') await cancel(f, held.dispatchId);
      assert.equal(held.decision, 'hold');
      assert.deepEqual(codes(held), ['permission_scope_unverified']);
      const loopback = await prepare(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'loopback'})}));
      assert.equal(loopback.decision, 'allow', JSON.stringify(loopback.reasons));
      await cancel(f, loopback.dispatchId);
      await fs.writeFile(filename, '[shell_environment_policy]\n# exclude = ["COMMENT"]\n');
      const commented = await prepare(f, domains());
      assert.equal(commented.decision, 'allow', JSON.stringify(commented.reasons));
      await cancel(f, commented.dispatchId);
    });
  }
});

test('duplicate requestId and task-role duplication stay per workflow', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const first = await prepare(f, {role: 'arc_planner', requestId: 'shared-req', taskId: 'T-1'});
  assert.equal(first.decision, 'allow');
  const other = await prepare(f, {role: 'arc_scouter', requestId: 'shared-req', taskId: 'T-2'}, {context: f.context({workflowId: 'wf-other'})});
  assert.equal(other.decision, 'allow');
  const sameTaskOtherWorkflow = await prepare(f, {role: 'arc_planner', requestId: 'fresh-req', taskId: 'T-1'}, {context: f.context({workflowId: 'wf-other'})});
  assert.equal(sameTaskOtherWorkflow.decision, 'allow');
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, first.dispatchId)), state: 'completed'});
  await writeLease(f.claudeHome, {...(await readLease(f.claudeHome, other.dispatchId)), state: 'completed'});
  const third = await prepare(f, {role: 'arc_scouter', requestId: 'shared-req', taskId: 'T-3'}, {context: f.context({workflowId: 'wf-third'})});
  assert.equal(third.decision, 'allow');
  const reused = await prepare(f, {role: 'arc_scouter', requestId: 'shared-req', taskId: 'T-4'});
  assert.equal(reused.decision, 'deny');
  assert.deepEqual(codes(reused), ['duplicate_dispatch']);
});

test('an unparsable lease file holds activation_unverified and points at the lease records', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  await fs.mkdir(dispatchDirectory(f.claudeHome), {mode: 0o700});
  await fs.writeFile(path.join(dispatchDirectory(f.claudeHome), 'broken.json'), '{nope');
  const result = await prepare(f, request('arc_planner'));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.match(result.reasons[0].releaseCondition, /arc-role-dispatch/);
  assert.match(result.reasons[0].releaseCondition, /lease/i);
});

test('Claude sandbox settings require both a passing G1 and a recorded object', async t => {
  const policyModule = await import('../../lib/runtime/role-dispatch-policy.mjs');
  assert.equal(policyModule.effectiveClaudeSandboxSettings({gates: {G1: 'fail'}, claudeSandboxSettings: {sandbox: {enabled: true}}}), null);
  assert.equal(policyModule.effectiveClaudeSandboxSettings({gates: {G1: 'pass'}, claudeSandboxSettings: {}}), null);
  assert.equal(policyModule.effectiveClaudeSandboxSettings({gates: {G1: 'pass'}, claudeSandboxSettings: null}), null);
  const recorded = {sandbox: {enabled: true}};
  assert.deepEqual(policyModule.effectiveClaudeSandboxSettings({gates: {G1: 'pass'}, claudeSandboxSettings: recorded}), recorded);
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_implementer: 'claude', arc_tester: 'claude', arc_planner: 'claude'}});
  await okClis(f);
  const noJson = policyWith({gates: {G1: 'pass', G2: 'pass'}, claudeSandboxSettings: null});
  for (const role of ['arc_implementer', 'arc_tester']) { const r = await prepare(f, request(role), {policy: noJson}); assert.equal(r.decision, 'hold', role); assert.deepEqual(codes(r), ['permission_scope_unverified'], role); }
  assert.equal((await prepare(f, request('arc_planner'), {policy: noJson})).decision, 'allow');
  const withJson = policyWith({gates: {G1: 'pass', G2: 'pass'}, claudeSandboxSettings: recorded});
  for (const role of ['arc_implementer', 'arc_tester']) assert.equal((await prepare(f, request(role), {policy: withJson})).decision, 'allow', role);
});

test('parallel prepare-dispatch calls create one lease per duplicate key and share capacity across routes', async t => {
  const wide = policyWith({lockRetryMs: 15000});
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex', arc_scouter: 'codex'}, limits: {total: 100, concurrent: 2}});
  await okClis(f);
  const taskRole = await Promise.all(Array.from({length: 6}, (_, i) => prepare(f, {role: 'arc_planner', requestId: `par-a-${i}`, taskId: 'T-par'}, {policy: wide})));
  assert.equal(taskRole.filter(r => r.decision === 'allow').length, 1);
  assert.ok(taskRole.filter(r => r.decision !== 'allow').every(r => r.decision === 'deny' || r.decision === 'hold'));
  assert.equal((await listLeases(f.claudeHome)).length, 1);
  const sameRequest = await Promise.all(Array.from({length: 6}, (_, i) => prepare(f, {role: 'arc_planner', requestId: 'par-b', taskId: `T-b-${i}`}, {policy: wide})));
  assert.equal(sameRequest.filter(r => r.decision === 'allow').length, 1);
  assert.equal((await listLeases(f.claudeHome)).length, 2);
  const bridges = await Promise.all(Array.from({length: 6}, (_, i) => prepare(f, {role: i % 2 ? 'arc_tester' : 'arc_scouter', ...(i % 2 ? {uiSurfaces: ['none'], mode: 'task'} : {}), requestId: `par-c-${i}`, taskId: `T-c-${i}`}, {policy: wide})));
  assert.ok(bridges.every(r => r.decision === 'hold' && codes(r).includes('capacity_exhausted')));
  assert.equal((await listLeases(f.claudeHome)).filter(lease => lease.route === 'bridge').length, 0);
});

test('parallel child processes reserve the same requestId exactly once', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const input = {hostPlatform: 'claude', executionEnvironment: 'claude-cli', role: 'arc_planner', expectedRevision: f.revision, requestId: 'proc-1', taskId: 'T-proc'};
  const results = await Promise.all(Array.from({length: 4}, () => runRequest(f, 'prepare-dispatch', input)));
  assert.equal(results.filter(r => r.json.decision === 'allow').length, 1, JSON.stringify(results.map(r => r.json)));
  assert.ok(results.filter(r => r.json.decision !== 'allow').every(r => [2, 3].includes(r.code)));
  assert.equal((await listLeases(f.claudeHome)).length, 1);
});

test('routing-status and prepare-dispatch report Unauthorized for a withheld Codex token without leaking token or error text',async t=>{
 const f=await createRoutingFixture(t,{roles:{arc_tester:'codex'}});await f.cli('claude',{version:'2.1.322'});
 for(const [authStatus,status,reason] of [['revoked','Unauthorized','token_rejected'],['chatgpt-ok','Available'],['error','Incomplete','status_command_failed']]) {
  await f.cli('codex',{authStatus,version:'codex-cli 0.167.0'});
  const value=await routingStatus({context:f.context(),policy:policyWith()});
  assert.deepEqual(value.platforms.codex.authentication,{status,...(reason?{reason}:{})});
  assert.doesNotMatch(JSON.stringify(value),/fixture-token-SECRET|refresh token/);
  if(status!=='Available') {
   const held=await prepare(f,request('arc_tester'));assert.equal(held.decision,'hold');assert.ok(codes(held).includes(status));
   assert.doesNotMatch(JSON.stringify(held),/fixture-token-SECRET|refresh token/);
  }
 }
 assert.equal(await leaseCount(f),0);
});

test('prepare holds permission_scope_unverified when allowedPaths cover a control file', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex', arc_tester: 'claude'}});
  await okClis(f);
  await t.test('native prepare allows a control-covering path', async () => {
    const result = await prepare(f, request('arc_tester', {allowedPaths: ['.claude/settings.json']}));
    assert.equal(result.route, 'native');
    assert.equal(result.decision, 'allow');
    assert.equal((await readLease(f.claudeHome, result.dispatchId)).state, 'reserved');
  });
  for (const entry of ['.claude/settings.json', '.git/hooks/', '.codex/config.toml']) {
    const result = await prepare(f, request('arc_implementer', {allowedPaths: [entry]}));
    assert.equal(result.decision, 'hold', entry);
    assert.ok(codes(result).includes('permission_scope_unverified'), entry);
    assert.equal(result.dispatchId, null, entry);
  }
  assert.equal(await leaseCount(f), 1);
});

test('buildBridgeInvocation rejects control-covering allowedPaths before reading the profile', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_implementer: 'codex'}});
  await assert.rejects(buildBridgeInvocation({
    lease: {role: 'arc_implementer', allowedPaths: ['.claude/settings.json']},
    config: {roles: {arc_implementer: {platform: 'codex'}}},
    homes: {codex: path.join(f.codexHome, 'missing')},
  }), {reasonCode: 'permission_scope_unverified'});
});

test('prepare holds Claude writing bridges for widening settings at the worktree root', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_implementer: 'claude', arc_planner: 'claude'}});
  await okClis(f);
  const cwd = path.join(f.cwd, 'src');
  await fs.mkdir(cwd);
  await fs.mkdir(path.join(f.cwd, '.claude'));
  await fs.writeFile(path.join(f.cwd, '.claude/settings.json'), '{"permissions":{"additionalDirectories":["../outside"]}}');
  const result = await prepare(f, request('arc_implementer'), {context: f.context({cwd})});
  assert.equal(result.route, 'bridge');
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['permission_scope_unverified']);
  assert.equal(result.dispatchId, null);
  assert.equal(await leaseCount(f), 0);
});

test('prepare allows a native Claude writing role and a Claude read bridge with widening settings', async t => {
  for (const [hostPlatform, role, route] of [['claude', 'arc_implementer', 'native'], ['codex', 'arc_planner', 'bridge']]) {
    const f = await createRoutingFixture(t, {hostPlatform, roles: {[role]: 'claude'}});
    await okClis(f);
    await fs.mkdir(path.join(f.cwd, '.claude'));
    await fs.writeFile(path.join(f.cwd, '.claude/settings.json'), '{"permissions":{"additionalDirectories":["../outside"]}}');
    const result = await prepare(f, request(role));
    assert.equal(result.route, route);
    assert.equal(result.decision, 'allow');
    assert.equal((await readLease(f.claudeHome, result.dispatchId)).state, 'reserved');
  }
});

async function userSandboxFixture(t, platform, hostPlatform = 'codex') {
  const roles = ['arc_implementer', 'arc_tester', 'arc_reviewer'];
  const f = await createRoutingFixture(t, {hostPlatform, roles: Object.fromEntries(roles.map(role => [role, 'claude']))});
  await okClis(f);
  if (platform === 'claude') return f;

  const filename = 'arc-role-platform-routing.prepared.json';
  const home = path.join(f.userHome, '.' + platform);
  const config = {...f.config, platforms: [...f.config.platforms, platform], roles: {...f.config.roles}};
  const claudeMarker = JSON.parse(await fs.readFile(path.join(f.claudeHome, filename), 'utf8'));
  const codexMarker = JSON.parse(await fs.readFile(path.join(f.codexHome, filename), 'utf8'));
  const profiles = {};
  await fs.mkdir(path.join(home, 'agents'), {recursive: true});
  await fs.cp(path.join(f.claudeHome, 'skills'), path.join(home, 'skills'), {recursive: true});
  for (const role of roles) {
    config.roles[role] = {platform, model: platform + '-test', effort: 'default'};
    const source = claudeMarker.profiles[role];
    const dest = 'agents/' + routingProfileFile(DEFAULT_PLATFORM_REGISTRY.getPlatform(platform), role);
    await fs.copyFile(path.join(f.claudeHome, source.path), path.join(home, dest));
    profiles[role] = {path: dest, hash: source.hash};
    delete claudeMarker.profiles[role];
  }
  const bytes = JSON.stringify(config);
  const configHash = planHash(bytes);
  await fs.writeFile(f.activePath, bytes);
  await Promise.all([
    fs.writeFile(path.join(f.claudeHome, filename), JSON.stringify({...claudeMarker, configHash})),
    fs.writeFile(path.join(f.codexHome, filename), JSON.stringify({...codexMarker, configHash})),
    fs.writeFile(path.join(home, filename), JSON.stringify({...claudeMarker, configHash, platform, targetHome: home, profiles})),
  ]);
  await f.cli(platform, {version: '1.0.89'});
  return f;
}

test('prepare-dispatch holds writer bridge when user settings widen scope', async t => {
  const cases = [
    ['claude sandbox', 'claude', '.claude/settings.json', '{"sandbox":{"filesystem":{"allowWrite":[]}}}'],
    ['grok sandbox', 'grok', '.grok/config.toml', '[sandbox.network]\nallow = []'],
    ['gemini sandbox', 'gemini', '.gemini/settings.json', '{"sandbox":false}'],
    ['gemini SEATBELT_PROFILE', 'gemini', null, 'SEATBELT_PROFILE'],
    ['gemini GEMINI_SANDBOX', 'gemini', null, 'GEMINI_SANDBOX'],
  ];
  for (const [name, platform, filename, value] of cases) {
    await t.test(name, async t => {
      const f = await userSandboxFixture(t, platform);
      const policy = policyWith({gates: {GG1: 'pass'}});
      if (filename) await fs.writeFile(path.join(f.userHome, filename), value);
      else f.env[value] = 'custom';
      for (const role of ['arc_implementer', 'arc_tester']) {
        const result = await prepare(f, request(role), {policy});
        assert.equal(result.route, 'bridge');
        assert.deepEqual(codes(result), ['permission_scope_unverified'], role);
        assert.equal(result.decision, 'hold');
        assert.equal(result.dispatchId, null);
      }
      const reviewer = await prepare(f, request('arc_reviewer'), {policy});
      assert.equal(reviewer.decision, 'allow', JSON.stringify(reviewer.reasons));
    });
  }
});

test('prepare-dispatch holds writer bridge when user sandbox settings cannot be verified', async t => {
  const cases = [
    ['grok parse failure with sandbox', 'grok', '.grok/config.toml', '[sandbox]\nallow = true\nname = """multi\nline"""'],
    ['grok parse failure without sandbox', 'grok', '.grok/config.toml', 'name = """multi\nline"""'],
    ['grok read failure', 'grok', '.grok/config.toml', null],
    ['gemini parse failure', 'gemini', '.gemini/settings.json', '{'],
    ['gemini read failure', 'gemini', '.gemini/settings.json', null],
  ];
  for (const [name, platform, filename, contents] of cases) {
    await t.test(name, async t => {
      const f = await userSandboxFixture(t, platform);
      const settings = path.join(f.userHome, filename);
      if (contents === null) await fs.mkdir(settings);
      else await fs.writeFile(settings, contents);
      const policy = policyWith({gates: {GG1: 'pass'}});
      for (const role of ['arc_implementer', 'arc_tester']) {
        const result = await prepare(f, request(role), {policy});
        assert.deepEqual(codes(result), ['permission_scope_unverified'], role);
        assert.equal(result.decision, 'hold');
        assert.equal(result.dispatchId, null);
      }
    });
  }
});

test('prepare-dispatch allows writer when user settings lack widening keys or route is native', async t => {
  const cases = [
    ['claude', 'codex', '.claude/settings.json', '{"sandbox":{"enabled":true,"filesystem":{"denyRead":[]}}}'],
    ['grok', 'codex', '.grok/config.toml', 'permission_mode = "ask"'],
    ['gemini', 'codex', '.gemini/settings.json', '{"tools":{"sandbox":true}}'],
    ['grok', 'codex', null],
    ['gemini', 'codex', null],
    ['claude', 'claude', '.claude/settings.json', '{"sandbox":{"enabled":false}}'],
  ];
  for (const [platform, hostPlatform, filename, contents] of cases) {
    await t.test(`${hostPlatform}/${platform} (${filename ?? 'missing settings'})`, async t => {
      const f = await userSandboxFixture(t, platform, hostPlatform);
      if (filename) await fs.writeFile(path.join(f.userHome, filename), contents);
      const policy = policyWith({gates: {GG1: 'pass'}});
      for (const role of ['arc_implementer', 'arc_tester']) {
        const result = await prepare(f, request(role), {policy});
        assert.equal(result.route, platform === hostPlatform ? 'native' : 'bridge');
        assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
      }
    });
  }
});

test('buildBridgeInvocation holds Claude Tester run and resume when local settings contain hooks', async t => {
  const f = await createRoutingFixture(t, {hostPlatform: 'codex', roles: {arc_tester: 'claude'}});
  await fs.mkdir(path.join(f.cwd, '.claude'));
  await fs.writeFile(path.join(f.cwd, '.claude/settings.local.json'), '{"hooks":{}}');
  for (const segment of [0, 1]) {
    await assert.rejects(buildBridgeInvocation({
      lease: {role: 'arc_tester', segment}, config: f.config, homes: f.homes, worktree: f.cwd,
    }), {reasonCode: 'permission_scope_unverified', message: /settings\.local\.json.*hooks/});
  }
});

test('prepare-dispatch emits toolAccessSuggestion for bridge tester', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.cwd);
  const cwd = path.join(root, 'sub');
  await fs.mkdir(cwd);
  await fs.writeFile(path.join(root, 'gradlew'), '');
  await fs.writeFile(path.join(cwd, 'go.mod'), '');
  const result = await prepare(f, request('arc_tester'), {context: f.context({cwd})});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessSuggestion, {
    markers: [{path: 'gradlew', envPreset: 'gradle'}, {path: 'sub/go.mod', envPreset: 'go'}],
    missingEnvPresets: ['gradle'],
    toolAccess: toolAccessRequest({network: 'loopback', envPresets: ['go', 'gradle']}),
    unavailable: [],
  });
  assert.deepEqual(result.toolAccessDefault.access.envPresets, ['go']);
});

test('prepare-dispatch suggests new presets from lock markers', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.cwd);
  const markers = [
    {path: 'pnpm-lock.yaml', envPreset: 'pnpm'},
    {path: 'poetry.lock', envPreset: 'poetry'},
    {path: 'uv.lock', envPreset: 'uv'},
  ];
  for (const marker of markers) await fs.writeFile(path.join(root, marker.path), '');
  const result = await prepare(f, request('arc_tester', {
    toolAccess: toolAccessRequest({network: null, envPresets: []}),
  }));
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.deepEqual(result.toolAccessSuggestion, {
    markers,
    missingEnvPresets: ['pnpm', 'poetry', 'uv'],
    toolAccess: toolAccessRequest({network: null, envPresets: ['pnpm', 'poetry', 'uv']}),
    unavailable: [],
  });
});

test('prepare omits suggestion for pyproject only', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  await fs.writeFile(path.join(await fs.realpath(f.cwd), 'pyproject.toml'), '');
  const result = await prepare(f, request('arc_tester'));
  assert.equal(result.decision, 'allow');
  assert.equal('toolAccessSuggestion' in result, false);
});

test('prepare-dispatch suggestion does not affect an explicit lease or args', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.cwd);
  const toolAccess = toolAccessRequest({network: 'loopback'});
  const before = await prepare(f, request('arc_tester', {toolAccess}));
  await fs.writeFile(path.join(root, 'gradlew'), '');
  const after = await prepare(f, request('arc_tester', {toolAccess}));
  assert.equal(before.decision, 'allow', JSON.stringify(before.reasons));
  assert.equal(after.decision, 'allow', JSON.stringify(after.reasons));
  assert.equal(Object.hasOwn(before, 'toolAccessSuggestion'), false);
  assert.deepEqual(after.toolAccessSuggestion?.markers, [{path: 'gradlew', envPreset: 'gradle'}]);
  const firstLease = await readLease(f.claudeHome, before.dispatchId);
  const secondLease = await readLease(f.claudeHome, after.dispatchId);
  assert.deepEqual(firstLease.toolAccess, secondLease.toolAccess);
  assert.equal(Object.hasOwn(secondLease, 'toolAccessSuggestion'), false);
  assert.deepEqual(before.toolAccessDefault, after.toolAccessDefault);
  assert.deepEqual(before.toolAccess.conditions, after.toolAccess.conditions);
  const build = lease => buildBridgeInvocation({
    lease: {...lease, dispatchId: firstLease.dispatchId}, config: f.config,
    homes: {codex: f.codexHome, claude: f.claudeHome}, worktree: root, resultPath: path.join(f.base, 'result.txt'),
    userHome: f.userHome, env: f.env, policy: policyWith(),
  });
  assert.equal((await build(firstLease)).argsDigest, (await build(secondLease)).argsDigest);
});

test('toolchain default marker changes the default lease and args', async t => {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex'}});
  await okClis(f);
  const root = await fs.realpath(f.cwd);
  const before = await prepare(f, request('arc_tester'));
  await fs.writeFile(path.join(root, 'go.mod'), '');
  const after = await prepare(f, request('arc_tester'));
  assert.equal(before.decision, 'allow', JSON.stringify(before.reasons));
  assert.equal(after.decision, 'allow', JSON.stringify(after.reasons));
  const firstLease = await readLease(f.claudeHome, before.dispatchId);
  const secondLease = await readLease(f.claudeHome, after.dispatchId);
  assert.deepEqual(firstLease.toolAccess.envPresets, []);
  assert.deepEqual(secondLease.toolAccess.envPresets, ['go']);
  const build = lease => buildBridgeInvocation({
    lease: {...lease, dispatchId: firstLease.dispatchId}, config: f.config,
    homes: {codex: f.codexHome, claude: f.claudeHome}, worktree: root, resultPath: path.join(f.base, 'result.txt'),
    userHome: f.userHome, env: f.env, policy: policyWith(),
  });
  assert.notEqual((await build(firstLease)).argsDigest, (await build(secondLease)).argsDigest);
});

test('prepare-dispatch omits suggestion', async t => {
  for (const [name, role, platform, decision] of [
    ['marker missing', 'arc_tester', 'codex', 'allow'],
    ['preset already granted', 'arc_tester', 'codex', 'allow'],
    ['native route', 'arc_tester', 'claude', 'allow'],
    ['reviewer role', 'arc_reviewer', 'codex', 'allow'],
    ['invalid request', 'arc_tester', 'codex', 'deny'],
    ['held request', 'arc_tester', 'codex', 'hold'],
  ]) {
    await t.test(name, async t => {
      const f = await createRoutingFixture(t, {roles: {[role]: platform}});
      await okClis(f);
      const root = await fs.realpath(f.cwd);
      if (name !== 'marker missing') await fs.writeFile(path.join(root, 'gradlew'), '');
      const extra = {};
      if (name === 'preset already granted') {
        const gradle = path.join(await fs.realpath(f.base), 'gradle');
        await fs.mkdir(gradle);
        f.env.GRADLE_USER_HOME = gradle;
        extra.toolAccess = toolAccessRequest({network: 'loopback', envPresets: ['gradle']});
      }
      if (name === 'invalid request') extra.toolAccess = {};
      if (name === 'held request') extra.toolAccess = toolAccessRequest({services: ['browser-playwright-firefox']});
      const result = await prepare(f, request(role, extra));
      assert.equal(result.decision, decision, JSON.stringify(result.reasons));
      if (decision === 'hold') assert.deepEqual(codes(result), ['permission_scope_unverified']);
      if (decision === 'deny') assert.deepEqual(codes(result), ['invalid_request']);
      assert.equal(Object.hasOwn(result, 'toolAccessSuggestion'), false);
    });
  }
});

test('toolchain default readdir failure keeps the loopback default and skips suggestion', async t => {
  for (const role of ['arc_tester', 'arc_implementer']) {
    await t.test(role, async t => {
      const f = await createRoutingFixture(t, {roles: {[role]: 'codex'}});
      await okClis(f);
      const root = await fs.realpath(f.cwd);
      await fs.writeFile(path.join(root, 'gradlew'), '');
      const {readdir} = fs;
      t.mock.method(fs, 'readdir', async (filename, ...args) => {
        if (filename === root) throw Object.assign(Error('unreadable fixture'), {code: 'EACCES'});
        return readdir(filename, ...args);
      });
      const result = await prepare(f, request(role));
      assert.equal(result.decision, 'allow');
      assert.deepEqual(result.reasons, []);
      assert.deepEqual(result.toolAccessDefault, {applied: true, access: toolAccessRequest({network: 'loopback'})});
      assert.equal(Object.hasOwn(result, 'toolAccessSuggestion'), false);
    });
  }
});

for (const role of ['arc_implementer', 'arc_tester']) {
  test(`${role} without uiSurfaces is denied`, async t => {
    const f = await createRoutingFixture(t);
    await okClis(f);
    const assignment = request(role);
    delete assignment.uiSurfaces;
    const result = await prepare(f, assignment);
    assert.equal(result.decision, 'deny');
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(result.invalidFields, [{field: 'uiSurfaces', problem: 'missing', expected: 'required for arc_implementer and arc_tester'}]);
    assert.equal(await leaseCount(f), 0);
  });
}

test('invalid surfaces and other roles use the documented problems', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  for (const [role, surfaces, problem, expected] of [
    ...[[], ['web', 'web'], ['none', 'app'], ['desktop'], 'web', null].map(surfaces =>
      ['arc_tester', surfaces, 'invalid_value', '["none"] or unique values of web, app, terminal']),
    ['arc_reviewer', ['none'], 'not_allowed', 'arc_implementer or arc_tester only'],
  ]) {
    const result = await prepare(f, request(role, {uiSurfaces: surfaces}));
    assert.equal(result.decision, 'deny');
    assert.deepEqual(codes(result), ['invalid_request']);
    assert.deepEqual(result.invalidFields, [{field: 'uiSurfaces', problem, expected}]);
  }
  assert.equal(await leaseCount(f), 0);
});

async function dispatchWithMaterials(t, {bridge = false} = {}) {
  const f = await createRoutingFixture(t, {roles: {arc_tester: bridge ? 'codex' : 'claude'}});
  await okClis(f);
  const references = path.join(f.claudeHome, 'skills/arc/references');
  for (const skill of ['ui-ux-pro-max', 'agent-browser']) {
    await fs.cp(new URL(`../../shared/skill/references/${skill}/`, import.meta.url),
      path.join(references, skill), {recursive: true});
  }
  return {f, references};
}

test('a UI dispatch creates a version 5 lease with sorted surfaces', async t => {
  const {f} = await dispatchWithMaterials(t);
  const result = await prepare(f, finalTester('initial', {uiSurfaces: ['app', 'web']}));
  assert.equal(result.decision, 'allow');
  const lease = await readLease(f.claudeHome, result.dispatchId);
  assert.equal(lease.version, 5);
  assert.deepEqual(lease.ui, {surfaces: ['web', 'app'], evidence: null});
  assert.deepEqual(result.uiSkills.surfaces, ['web', 'app']);
});

for (const scope of ['initial', 'recheck']) {
  test(`final ${scope} testers with UI surfaces receive materials and need evidence`, async t => {
    const {f, references} = await dispatchWithMaterials(t);
    const {json: result} = await runRequest(f, 'prepare-dispatch', {
      hostPlatform: 'claude', executionEnvironment: 'claude-cli', expectedRevision: f.revision,
      ...finalTester(scope, {uiSurfaces: ['terminal']}),
    });
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
    assert.equal(result.uiSkills.delivery, 'brief');
    const brief = 'Original brief\n\n' + result.uiSkills.briefText;
    assert.match(brief, /^Original brief\n\n## ARC UI skills \(required\)\n/);
    assert.ok(brief.includes(path.join(references, 'ui-ux-pro-max/references/quick-reference.md')));
    const observation = {context: f.context(), dispatchId: result.dispatchId, policy: policyWith()};
    assert.equal((await recordRoleObservation({...observation, event: 'started', nativeAgentId: 'ui-tester'})).decision, 'allow');
    const completion = {...observation, event: 'completed'};
    const denied = await recordRoleObservation(completion);
    assert.equal(denied.decision, 'deny');
    assert.deepEqual(codes(denied), ['invalid_request']);
    assert.deepEqual(denied.invalidFields, [{field: 'uiEvidence', problem: 'missing', expected: 'required with event completed for a UI dispatch'}]);
    assert.equal((await readLease(f.claudeHome, result.dispatchId)).state, 'running');
    const example = {version: 1, materials: {'ui-ux-pro-max': {status: 'used', checks: [
      {evidence: 'evidence/focus.png', verdict: 'proven', item: 'Visible keyboard focus'},
    ]}}};
    const rejected = await recordRoleObservation({...completion, uiEvidence: example});
    assert.equal(rejected.decision, 'deny');
    assert.deepEqual(rejected.invalidFields?.map(({field, problem}) => [field, problem]),
      [['uiEvidence.materials.ui-ux-pro-max.checks[0]', 'invalid_value']]);
    assert.equal((await readLease(f.claudeHome, result.dispatchId)).state, 'running');
    const uiEvidence = {version: 1, materials: {'ui-ux-pro-max': {status: 'unavailable', reason: 'environment_blocked', detail: 'Fixture environment'}}};
    const completed = await recordRoleObservation({...completion, uiEvidence});
    assert.equal(completed.decision, 'allow');
    assert.deepEqual(completed.ui, {surfaces: ['terminal'], evidenceRecorded: true});
    const lease = await readLease(f.claudeHome, result.dispatchId);
    assert.equal(lease.state, 'completed');
    assert.deepEqual(lease.ui.evidence, uiEvidence);
  });
}

test('none returns empty materials and null text even with damaged material', async t => {
  const {f, references} = await dispatchWithMaterials(t);
  await fs.writeFile(path.join(references, 'ui-ux-pro-max/provenance.json'), 'damaged');
  const result = await prepare(f, request('arc_implementer', {uiSurfaces: ['none'], allowedPaths: ['src/views/main.tsx']}));
  assert.equal(result.decision, 'allow');
  assert.deepEqual(result.uiSkills, {surfaces: ['none'], delivery: 'none', materials: [], briefText: null,
    warnings: [{code: 'surface_none_with_ui_paths', detail: 'src/views/main.tsx'}]});
  assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).ui, {surfaces: ['none'], evidence: null});
});

test('damaged materials hold with activation_unverified and create no lease', async t => {
  const {f, references} = await dispatchWithMaterials(t);
  await fs.writeFile(path.join(references, 'ui-ux-pro-max/scripts/search.py'), 'damaged');
  const result = await prepare(f, finalTester('initial', {uiSurfaces: ['terminal']}));
  assert.equal(result.decision, 'hold');
  assert.deepEqual(codes(result), ['activation_unverified']);
  assert.equal(await leaseCount(f), 0);
  assert.equal(Object.hasOwn(result, 'uiSkills'), false);
});

test('bridge runtime delivery allows warnings and a missing program for a web Tester', async t => {
  const {f} = await dispatchWithMaterials(t, {bridge: true});
  const result = await prepare(f, finalTester('initial', {uiSurfaces: ['web']}));
  assert.equal(result.decision, 'allow');
  assert.equal(result.uiSkills.delivery, 'runtime');
  assert.equal(result.uiSkills.briefText, null);
  assert.deepEqual(result.uiSkills.warnings.map(warning => warning.code), ['browser_service_not_requested']);
  const browser = result.uiSkills.materials.find(material => material.id === 'agent-browser');
  assert.match(browser.version, /^\d+\.\d+\.\d+/);
  assert.equal(browser.available, false);
  assert.equal(browser.unavailableReason, 'program_missing');
});

test('a Reviewer gets a version 5 lease with ui null and no uiSkills', async t => {
  const f = await createRoutingFixture(t);
  await okClis(f);
  const result = await prepare(f, request('arc_reviewer'));
  assert.equal(result.decision, 'allow');
  assert.equal(Object.hasOwn(result, 'uiSkills'), false);
  const lease = await readLease(f.claudeHome, result.dispatchId);
  assert.equal(lease.version, 5);
  assert.equal(lease.ui, null);
});

const screenlessTesterModes = [{mode: 'task'}, {mode: 'baseline'}, {mode: 'final', finalScope: 'shard'}];

test('task, baseline and final shard testers with UI surfaces are denied without a lease', async t => {
  const {f} = await dispatchWithMaterials(t);
  for (const mode of screenlessTesterModes) {
    for (const surface of ['web', 'app', 'terminal']) {
      const result = await prepare(f, request('arc_tester', {...mode, uiSurfaces: [surface]}));
      assert.equal(result.decision, 'deny');
      assert.deepEqual(codes(result), ['invalid_request']);
      assert.deepEqual(result.invalidFields, [
        {field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] unless mode is final with finalScope initial or recheck'},
      ]);
      assert.equal(await leaseCount(f), 0);
    }
  }
});

test('a task tester with none gets no UI text and a none lease', async t => {
  const {f} = await dispatchWithMaterials(t);
  for (const mode of [...screenlessTesterModes, {mode: 'final', finalScope: 'initial'}, {mode: 'final', finalScope: 'recheck'}]) {
    const result = await prepare(f, request('arc_tester', mode));
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
    assert.deepEqual(result.uiSkills, {surfaces: ['none'], delivery: 'none', briefText: null, materials: [], warnings: []});
    assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).ui, {surfaces: ['none'], evidence: null});
    await cancel(f, result.dispatchId);
  }
});

test('a native task tester with none completes without uiEvidence', async t => {
  const {f} = await dispatchWithMaterials(t);
  const result = await prepare(f, request('arc_tester'));
  assert.equal(result.decision, 'allow');
  assert.equal(result.route, 'native');
  const observation = {context: f.context(), dispatchId: result.dispatchId, policy: policyWith()};
  assert.equal((await recordRoleObservation({...observation, event: 'started', nativeAgentId: 'task-tester'})).decision, 'allow');
  assert.equal((await recordRoleObservation({...observation, event: 'completed'})).decision, 'allow');
  assert.equal((await readLease(f.claudeHome, result.dispatchId)).state, 'completed');
});

test('testers without screens get no surface_none_with_ui_paths warning while implementers keep it', async t => {
  const {f} = await dispatchWithMaterials(t);
  const allowedPaths = ['src/app.tsx'];
  for (const mode of screenlessTesterModes) {
    const result = await prepare(f, request('arc_tester', {...mode, allowedPaths}));
    assert.equal(result.decision, 'allow');
    assert.deepEqual(result.uiSkills.warnings, []);
    assert.deepEqual((await readLease(f.claudeHome, result.dispatchId)).allowedPaths, allowedPaths);
  }
  const implementer = await prepare(f, request('arc_implementer', {allowedPaths}));
  assert.equal(implementer.decision, 'allow');
  assert.deepEqual(implementer.uiSkills.warnings, [{code: 'surface_none_with_ui_paths', detail: 'src/app.tsx'}]);
});

async function pastUiImplementer(f, uiSurfaces, context = f.context()) {
  const result = await prepare(f, request('arc_implementer', {uiSurfaces}), {context});
  assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  assert.equal((await cancelRoleDispatch({context, dispatchId: result.dispatchId})).decision, 'allow');
}

const surfaceWarningCode = 'final_tester_surface_none_after_ui_work';
const surfaceWarnings = result => result.uiSkills.warnings.filter(({code}) => code === surfaceWarningCode);

test('a final initial tester with none after UI implementers gets one surface warning', async t => {
  const {f} = await dispatchWithMaterials(t);
  for (const surfaces of [['terminal'], ['web', 'terminal'], ['none']]) await pastUiImplementer(f, surfaces);
  const result = await prepare(f, finalTester('initial'));
  assert.equal(result.decision, 'allow');
  assert.deepEqual(surfaceWarnings(result), [{code: surfaceWarningCode, detail: 'web, terminal'}]);
});

test('the surface warning is absent for recheck, none implementers, another workflow, another repository and UI initial testers', async t => {
  const {f} = await dispatchWithMaterials(t);
  const {cwd} = await secondRepository(f);
  await pastUiImplementer(f, ['none']);
  await pastUiImplementer(f, ['web'], f.context({workflowId: 'wf-other'}));
  await pastUiImplementer(f, ['web'], f.context({cwd}));
  const initial = await prepare(f, finalTester('initial'));
  assert.equal(initial.decision, 'allow');
  assert.deepEqual(surfaceWarnings(initial), []);
  await pastUiImplementer(f, ['web']);
  for (const assignment of [finalTester('recheck'), finalTester('initial', {uiSurfaces: ['web']})]) {
    const result = await prepare(f, assignment);
    assert.equal(result.decision, 'allow');
    assert.deepEqual(surfaceWarnings(result), []);
  }
});

test('the surface warning changes no decision, lease or brief text', async t => {
  const {f} = await dispatchWithMaterials(t);
  const other = await dispatchWithMaterials(t);
  await pastUiImplementer(f, ['app']);
  const assignment = finalTester('initial');
  const warned = await prepare(f, assignment);
  const plain = await prepare(other.f, assignment);
  assert.equal(warned.decision, 'allow');
  assert.equal(warned.decision, plain.decision);
  assert.equal(warned.uiSkills.briefText, plain.uiSkills.briefText);
  const comparable = async (fixture, result) => {
    const {dispatchId, createdAt, updatedAt, ...lease} = await readLease(fixture.claudeHome, result.dispatchId);
    return lease;
  };
  assert.deepEqual(await comparable(f, warned), await comparable(other.f, plain));
  assert.deepEqual(surfaceWarnings(warned), [{code: surfaceWarningCode, detail: 'app'}]);
  assert.deepEqual(surfaceWarnings(plain), []);
});

test('follow-up task Tester dispatch holds without reserving a lease', async t => {
  for (const scenario of ['follow-up', 'regular', 'final', 'other task', 'missing state', 'damaged state']) {
    await t.test(scenario, async t => {
      const repo = await planFixture(t, {combinedDocs: true});
      await repo.commit(planBytes);
      const {f} = repo;
      const taskId = 'T3';
      const assignment = request('arc_implementer', {taskId, planRef: planRef()});
      if (scenario !== 'missing state') {
        await repo.prepareAssignment(assignment);
        const statePath = await workflowStatePath(await resolveWorktree(f.cwd), f.context().workflowId);
        const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
        if (scenario !== 'regular') state.tasks.find(task => task.id === taskId).followUp = {findingIds: ['F1']};
        await fs.writeFile(statePath, scenario === 'damaged state' ? '{' : JSON.stringify(state));
      }
      const selectedTask = scenario === 'other task' ? 'another-task' : taskId;
      const input = scenario === 'final'
        ? finalTester('initial', {taskId})
        : request('arc_tester', {taskId: selectedTask});
      const before = await leaseCount(f);
      const result = await prepare(f, input);
      if (scenario === 'follow-up') {
        assert.equal(result.decision, 'hold');
        assert.deepEqual(codes(result), ['follow_up_task_tester']);
        assert.equal(Object.hasOwn(result, 'finalTesterBrief'), false);
        assert.equal(await leaseCount(f), before);
      } else {
        assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
        assert.deepEqual(codes(result), []);
        assert.equal(await leaseCount(f), before + 1);
      }
    });
  }
});

test('allowed final Tester dispatch lists the exact brief fields and reserves a lease', async t => {
  const common = ['mode', 'finalScope', 'verifiedHead', 'logDirectory', 'perTestResults', 'selectionReasons', 'requiredTools'];
  const behaviorFields = ['criterion', 'surface', 'tool', 'entryPoint', 'interactions', 'testData', 'evidence', 'gate'];
  for (const [scope, fields] of [
    ['initial', ['combinedRelatedTests', 'contractTests', 'checkScripts', 'rechangedFiles', 'triggerJudgment', 'fullRegressionDecision', 'finalBehaviorChecks']],
    ['recheck', ['stagedPaths', 'findingsBeingResolved', 'fixRelatedTests', 'rechangedFiles', 'finalBehaviorChecks']],
    ['shard', ['shard', 'shardManifest']],
  ]) {
    for (const surface of scope === 'shard' ? ['none'] : ['none', 'terminal']) {
      await t.test(`${scope} / ${surface}`, async t => {
        const {f} = await dispatchWithMaterials(t);
        const input = finalTester(scope, {uiSurfaces: [surface]});
        const before = await leaseCount(f);
        const result = surface === 'terminal'
          ? (await runRequest(f, 'prepare-dispatch', {
            hostPlatform: 'claude', executionEnvironment: 'claude-cli', expectedRevision: f.revision, ...input,
          })).json
          : await prepare(f, input);
        assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
        assert.equal(await leaseCount(f), before + 1);
        const lease = await readLease(f.claudeHome, result.dispatchId);
        assert.equal(lease.state, 'reserved');
        assert.deepEqual(lease.gate, scopedFinal(scope));
        assert.deepEqual(result.finalTesterBrief, {
          finalScope: scope,
          required: [...common, ...fields],
          behaviorCheckFields: scope === 'shard' ? [] : behaviorFields,
          citations: [
            'references/verification.md#test-scope-and-result-comparison',
            ...(surface === 'none' ? [] : ['references/verification.md#ui-browser-acceptance-checks']),
          ],
        });
      });
    }
  }
});

test('task Tester, other roles and held final Tester omit the final brief', async t => {
  const {f} = await dispatchWithMaterials(t);
  for (const role of ['arc_tester', 'arc_scouter']) {
    const result = await prepare(f, request(role));
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
    assert.equal(Object.hasOwn(result, 'finalTesterBrief'), false);
    await cancel(f, result.dispatchId);
  }
  const missingMaterials = await createRoutingFixture(t);
  await okClis(missingMaterials);
  const held = await prepare(missingMaterials, finalTester('initial', {uiSurfaces: ['terminal']}));
  assert.equal(held.decision, 'hold');
  assert.equal(Object.hasOwn(held, 'finalTesterBrief'), false);
});

// The Windows sandbox check at prepare (WC-05). The gates change only through the policy argument, never through product input.
const windowsPolicy = policyWith({gates: {GW1: 'pass'}});
const windowsCheckFailure = {ok: false, code: 'windows_sandbox_check_failed', message: 'Fixture hold. Failed check: write-outside (forbidden access succeeded).',
  failed: 'write-outside', durationMs: 12, checks: {'write-outside': 'allowed'}};
function windowsCheck(result = {ok: true, durationMs: 1, checks: {}}) {
  const calls = [];
  return {calls, windowsSandbox: {osRelease: '10.0.26200', check: async (...args) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return typeof result === 'function' ? result() : result;
  }}};
}
const prepareWindows = (f, assignment, {check = windowsCheck(), policy = windowsPolicy, hostOs = 'win32', context = f.context(), now, windowsSandbox = check.windowsSandbox} = {}) =>
  prepareRoleDispatch({context, assignment, expectedRevision: f.revision, policy, hostOs, now, windowsSandbox});
async function windowsFixture(t, options = {}) {
  const f = await createRoutingFixture(t, {roles: {arc_tester: 'codex', arc_implementer: 'codex', arc_reviewer: 'codex', arc_planner: 'codex'}, ...options});
  await okClis(f);
  return f;
}
async function assertNothingReserved(f, before = []) {
  assert.deepEqual(await fs.readdir(dispatchDirectory(f.claudeHome)).catch(() => []), before);
  await assert.rejects(fs.stat(path.join(f.cwd, '.git/arc')), {code: 'ENOENT'});
}

test('prepare holds without a lease when the Windows check fails', async t => {
  const f = await windowsFixture(t);
  const failed = windowsCheck(windowsCheckFailure);
  const held = await prepareWindows(f, request('arc_tester'), {check: failed});
  assert.equal(held.decision, 'hold');
  assert.equal(held.routeStatus, 'held');
  assert.equal(held.dispatchId, null);
  assert.deepEqual(held.reasons, [{code: windowsCheckFailure.code, releaseCondition: windowsCheckFailure.message}]);
  assert.equal(failed.calls.length, 1);
  await assertNothingReserved(f);

  const passed = windowsCheck();
  const allowed = await prepareWindows(f, request('arc_tester'), {check: passed});
  assert.equal(allowed.decision, 'allow', JSON.stringify(allowed.reasons));
  assert.equal(passed.calls.length, 1);
  assert.equal((await readLease(f.claudeHome, allowed.dispatchId)).state, 'reserved');
});

test('prepare holds when the Windows check throws or returns no verdict', async t => {
  const f = await windowsFixture(t);
  for (const result of [Error('broken check'), () => undefined, () => ({})]) {
    const check = windowsCheck(result), held = await prepareWindows(f, request('arc_tester'), {check});
    assert.equal(held.decision, 'hold');
    assert.deepEqual(held.reasons, [{code: 'windows_sandbox_check_failed',
      releaseCondition: reason('windows_sandbox_check_failed').releaseCondition + ' Failed check: control (control failed).'}]);
    assert.equal(check.calls.length, 1);
    await assertNothingReserved(f);
  }
});

test('prepare runs the Windows check before any record while the routing lock is held', async t => {
  const f = await windowsFixture(t);
  let seen;
  const check = windowsCheck(async () => {
    seen = {store: await fs.readdir(dispatchDirectory(f.claudeHome)).catch(() => []),
      locked: await fs.stat(path.join(f.claudeHome, 'arc-role-platform-routing.lock')).then(() => true, () => false)};
    return windowsCheckFailure;
  });
  assert.equal((await prepareWindows(f, request('arc_tester'), {check})).decision, 'hold');
  assert.deepEqual(seen, {store: [], locked: true});
});

test('prepare skips the Windows check when another reason holds', async t => {
  await t.test('no authentication', async t => {
    const f = await windowsFixture(t), check = windowsCheck();
    await f.cli('codex', {auth: 'unauthorized', version: 'codex-cli 0.167.0'});
    assert.deepEqual(codes(await prepareWindows(f, request('arc_tester'), {check})), ['Unauthorized']);
    assert.equal(check.calls.length, 0);
  });
  await t.test('capacity', async t => {
    const f = await windowsFixture(t, {limits: {total: 100, concurrent: 1}}), check = windowsCheck();
    await capacityLease(f, 'running', {state: 'running', updatedAt: capacityTime(1)});
    assert.deepEqual(codes(await prepareWindows(f, request('arc_tester'), {check, now: capacityNow})), ['capacity_exhausted']);
    assert.equal(check.calls.length, 0);
  });
  await t.test('cooperative assignment', async t => {
    const repo = await planFixture(t, {roles: {arc_implementer: 'codex'}}), check = windowsCheck();
    await repo.commit(planBytes);
    const held = await prepareWindows(repo.f, request('arc_implementer', {planRef: planRef()}), {check});
    assert.deepEqual(codes(held), ['cooperative_assignment_missing']);
    assert.equal(check.calls.length, 0);
  });
  await t.test('unmeasured tool access', async t => {
    const f = await windowsFixture(t), check = windowsCheck();
    const held = await prepareWindows(f, request('arc_tester', {toolAccess: toolAccessRequest({network: 'domains', domains: ['example.com']})}), {check});
    assert.deepEqual(codes(held), ['permission_scope_unverified']);
    assert.equal(check.calls.length, 0);
    await assertNothingReserved(f);
  });
});

test('prepare holds a closed gate or an old Windows build without the check', async t => {
  const f = await windowsFixture(t), check = windowsCheck();
  for (const role of ['arc_tester', 'arc_implementer', 'arc_reviewer']) {
    assert.deepEqual(codes(await prepareWindows(f, request(role), {check, policy: policyWith({gates: {GW1: 'unmeasured'}})})), ['platform_sandbox_unmeasured'], role);
  }
  const old = await prepareWindows(f, request('arc_tester'), {windowsSandbox: {...check.windowsSandbox, osRelease: '10.0.19045'}});
  assert.deepEqual(old.reasons, [reason('windows_sandbox_unsupported')]);
  assert.equal(check.calls.length, 0);
  await assertNothingReserved(f);
});

test('the default gates open Windows Codex roles and Claude writers', async t => {
  const f = await windowsFixture(t);
  const g = await createRoutingFixture(t, {roles: {arc_implementer: 'claude', arc_tester: 'claude'}, hostPlatform: 'codex'});
  await okClis(g);
  // G2 is the approval gate of a Codex host. The Windows gates keep their default values.
  for (const [fixture, policy, roles, closed] of [
    [f, policyWith(), ['arc_tester', 'arc_implementer', 'arc_reviewer', 'arc_planner'], {GW1: 'unmeasured'}],
    [g, policyWith({gates: {G2: 'pass'}}), ['arc_tester', 'arc_implementer'], {G2: 'pass', GW2: 'unmeasured'}],
  ]) for (const role of roles) {
    const label = `${fixture.hostPlatform} host ${role}`, check = windowsCheck();
    const held = await prepareWindows(fixture, request(role), {check, policy: policyWith({gates: closed})});
    assert.deepEqual(codes(held), ['platform_sandbox_unmeasured'], label);
    const old = await prepareWindows(fixture, request(role), {policy, windowsSandbox: {...check.windowsSandbox, osRelease: '10.0.19045'}});
    assert.deepEqual(old.reasons, [reason('windows_sandbox_unsupported')], label);
    assert.equal(check.calls.length, 0, label);
    const allowed = await prepareWindows(fixture, request(role), {check, policy});
    assert.equal(allowed.decision, 'allow', `${label} ${JSON.stringify(allowed.reasons)}`);
    assert.equal(check.calls.length, 1, label);
  }
});

test('Grok and Gemini writers stay held on Windows with both gates open', () => {
  for (const platform of ['grok', 'gemini']) for (const role of ['arc_implementer', 'arc_tester']) {
    const held = platformSandboxHold({platform, role, hostOs: 'win32', osRelease: '10.0.26200'});
    assert.equal(held?.reasonCode, 'platform_sandbox_unmeasured', `${platform} ${role}`);
  }
});

test('prepare passes the effective grants to the check', async t => {
  const f = await windowsFixture(t);
  const inputOf = async (role, extra) => {
    const check = windowsCheck(), result = await prepareWindows(f, request(role, extra), {check});
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
    assert.equal(check.calls.length, 1, role);
    return check.calls[0][0];
  };
  const tester = await inputOf('arc_tester');
  assert.equal(tester.request.kind, 'workspace-loopback');
  assert.equal((await inputOf('arc_tester', {toolAccess: toolAccessRequest()})).request.kind, 'workspace');
  assert.equal((await inputOf('arc_reviewer')).request.kind, 'read-only');

  const target = await resolveWorktree(f.cwd);
  assert.equal(tester.target.realpath, target.realpath);
  assert.equal(tester.target.gitDir, target.gitDir);
  assert.equal(tester.target.gitCommonDir, target.gitCommonDir);
  assert.equal(tester.cli.platform, 'codex');
  assert.equal(tester.cliVersion, '0.167.0');
  assert.equal(tester.context.cwd, f.cwd);
  assert.equal(tester.context.env, f.env);
  for (const dir of [f.codexHome, f.claudeHome, path.join(f.userHome, '.gemini'), path.join(f.userHome, '.grok'),
    path.dirname(fileURLToPath(new URL('../../lib/runtime/role-routing.mjs', import.meta.url)))]) assert.ok(tester.protectedDirs.includes(dir), dir);
  assert.ok(tester.protectedDirs.every(dir => path.isAbsolute(dir)));
});

test('prepare never calls the Windows check outside Windows Codex sandbox roles', async t => {
  const f = await windowsFixture(t), check = windowsCheck(windowsCheckFailure);
  for (const hostOs of ['darwin', 'linux']) for (const role of ['arc_tester', 'arc_reviewer']) {
    const result = await prepareWindows(f, request(role), {check, hostOs});
    assert.equal(result.decision, 'allow', JSON.stringify(result.reasons));
  }
  const g = await createRoutingFixture(t, {roles: {arc_scouter: 'claude'}, hostPlatform: 'codex'});
  await okClis(g);
  const reader = await prepareWindows(g, request('arc_scouter'), {check, policy: policyWith({gates: {GW1: 'pass', G2: 'pass'}})});
  assert.equal(reader.decision, 'allow', JSON.stringify(reader.reasons));
  assert.equal(check.calls.length, 0);
});

test('prepare holds a Windows Codex role whose worktree cannot be found', async t => {
  const f = await windowsFixture(t), check = windowsCheck();
  const held = await prepareWindows(f, request('arc_reviewer'), {check, context: f.context({cwd: f.base})});
  assert.equal(held.decision, 'hold');
  assert.deepEqual(held.reasons, [reason('permission_scope_unverified')]);
  assert.equal(check.calls.length, 0);
  await assertNothingReserved(f);
});

test('windowsSandboxFailure holds when the needed sandbox cannot be named', async () => {
  const {windowsSandboxFailure} = await import('../../lib/runtime/role-routing.mjs');
  const check = windowsCheck(), base = {hostOs: 'win32', target: {}, context: {}, homes: {}, cli: {}, cliVersion: null, check: check.windowsSandbox.check};
  // A writer without grants, and a network the profile does not cover.
  for (const grants of [null, {network: 'domains'}]) {
    const failure = await windowsSandboxFailure({...base, platform: 'codex', role: 'arc_tester', grants});
    assert.deepEqual([failure.code, failure.message], ['permission_scope_unverified', reason('permission_scope_unverified').releaseCondition]);
  }
  assert.equal(check.calls.length, 0);
  assert.equal(await windowsSandboxFailure({...base, platform: 'gemini', role: 'arc_reviewer', grants: null}), null);
});
