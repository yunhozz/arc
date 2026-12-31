import test from 'node:test';
import assert from 'node:assert/strict';
import * as dispatchPolicy from '../../lib/runtime/role-dispatch-policy.mjs';
import {CODEX_PROFILE_ARGS_FORM, DEFAULT_POLICY, reason, RELEASE_CONDITIONS, ROLE_TIMEOUT_MINUTES} from '../../lib/runtime/role-dispatch-policy.mjs';

test('arc_tester timeout is 60 minutes', () => {
  assert.equal(ROLE_TIMEOUT_MINUTES.arc_tester, 60);
  assert.equal(ROLE_TIMEOUT_MINUTES.arc_architect, 20);
  assert.equal(Object.hasOwn(ROLE_TIMEOUT_MINUTES, 'arc_qa'), false);
});

test('Codex profile argv uses the accepted exec form', () => {
  // Codex 0.170.0, 2026-11-24, MI-1
  assert.equal(CODEX_PROFILE_ARGS_FORM, 'B');
});

test('Windows runtime reasons provide release conditions', () => {
  const actions = {
    cli_not_found: /^Install /,
    cli_unsupported_launcher: /^Install /,
    command_line_too_long: /^Shorten /,
    platform_sandbox_unmeasured: /^Route this role to a native platform or use Standalone\.$/,
    launcher_unavailable: /^Reinstall /,
    job_name_conflict: /^Retry /,
    scratch_unverified: /^Set /,
  };
  for (const [code, action] of Object.entries(actions)) {
    assert.match(reason(code).releaseCondition, action);
  }
});

test('Windows reason codes carry the approved wording', () => {
  const wording = {
    windows_sandbox_unsupported: 'This Windows version does not provide the sandbox that Mixed delegation needs. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later. Otherwise route this role to a native platform or use Standalone.',
    windows_sandbox_check_failed: 'The sandbox check on this PC did not confirm the required isolation, so the role was not started. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later, and update the Codex CLI, then try again. Otherwise route this role to a native platform or use Standalone.',
    sandbox_cli_required: 'On Windows, Claude Implementer and Tester run commands inside the Codex CLI sandbox. Install the Codex CLI so that it is found on PATH. Signing in to Codex is not required.',
    cli_version_unsupported: 'Update Claude Code to 2.1.358 or later, then try again.',
  };
  for (const [code, text] of Object.entries(wording)) assert.equal(RELEASE_CONDITIONS[code], text, code);
  assert.deepEqual([...dispatchPolicy.WINDOWS_SANDBOX_HOLD_CODES].sort(), [...Object.keys(wording), 'platform_sandbox_unmeasured'].sort());
  assert.equal(Object.isFrozen(dispatchPolicy.WINDOWS_SANDBOX_HOLD_CODES), true);
});

test('Windows Codex constants record the G1 measurements', () => {
  // Codex 0.180.0, 2026-12-29, Windows 26200.9457, G1-6 and G1-7
  assert.deepEqual(dispatchPolicy.CODEX_WINDOWS_SANDBOX_TYPES, {readOnly: 'read-only', profile: 'workspace-write'});
  assert.equal(Object.isFrozen(dispatchPolicy.CODEX_WINDOWS_SANDBOX_TYPES), true);
  assert.equal(dispatchPolicy.CODEX_WINDOWS_DENY_CREDENTIALS, true);
});

test('Windows gates record the G2 results', () => {
  // Codex 0.180.0 and Claude Code 2.1.358, 2026-12-31, Windows 11 26H2 26300.10251, G2-1 to G2-8
  const {GW1, GW2} = dispatchPolicy.BRIDGE_GATE_RESULTS;
  assert.deepEqual({GW1, GW2}, {GW1: 'pass', GW2: 'pass'});
});

test('scratch_unverified release condition names TMPDIR and TEMP', () => {
  const {releaseCondition} = reason('scratch_unverified');
  assert.match(releaseCondition, /^Set /);
  assert.match(releaseCondition, /\bTMPDIR\b/);
  assert.match(releaseCondition, /\bTEMP\b/);
});

test('dispatch_start_unrecorded release condition', () => {
  assert.equal(reason('dispatch_start_unrecorded').releaseCondition,
    'The supervisor start was not recorded in the lease; the started supervisor was stopped and the worktree record restored as reported in startCleanup. Make the dispatch store in the anchor home writable, then run run-dispatch or resume again for the same dispatch, or cancel it.');
});

test('prior_native_lease_unobserved release condition', () => {
  assert.equal(reason('prior_native_lease_unobserved').releaseCondition,
    'An earlier native dispatch of this workflow was reserved but its start was never recorded. For each listed dispatch, record observe started with nativeAgentId and then completed or failed, or record cancelled if it never ran, then prepare again.');
});

test('final gate release conditions', async t => {
  await t.test('final_tester_required', () => {
    assert.equal(reason('final_tester_required').releaseCondition,
      'Dispatch a fresh mode: final Tester after the last Implementer finished, let it complete (record the completed event for a native route), then prepare the final Reviewer again.');
  });
  await t.test('final_review_dispatch_active', () => {
    assert.equal(reason('final_review_dispatch_active').releaseCondition,
      'Finish the listed Implementer or Tester dispatches of this workflow with observe or cancel, then prepare the final Reviewer again.');
  });
  await t.test('final_review_loop_active', () => {
    assert.equal(reason('final_review_loop_active').releaseCondition,
      'The final Reviewer correction loop of this plan workflow has begun. Route final Reviewer findings through Implementer → Reviewer recheck without a mode: final Tester; do not prepare or resume a mode: final Tester in this workflow.');
    assert.deepEqual(Object.keys(RELEASE_CONDITIONS).filter(code => code.startsWith('final_')),
      ['final_tester_required', 'final_review_dispatch_active', 'final_review_loop_active', 'final_review_reserved', 'final_scope_mismatch']);
  });
  await t.test('final_review_reserved', () => {
    assert.equal(reason('final_review_reserved').releaseCondition,
      'A Reviewer of this workflow is reserved but not started. Cancel that reservation (observe cancelled for a native route, cancel for a bridge route), resume the mode: final Tester, and prepare the Reviewer again after the Tester completes.');
  });
  await t.test('final_scope_mismatch', () => {
    assert.equal(reason('final_scope_mismatch').releaseCondition,
      'Declare the finalScope that matches the workflow: initial for the first mode: final Tester, or its replacement while none has completed; shard for a fresh shard Tester of the approved full regression before any fix; recheck for a fresh recheck after a fix. After a fix, never resume a mode: final Tester; prepare a fresh one with finalScope recheck.');
  });
});

test('new reasons and staleReservedMs', async t => {
  await t.test('uncommitted documents', () => {
    assert.equal(reason('plan_documents_uncommitted').releaseCondition,
      'Commit the approved planning documents so HEAD contains each of them with no staged change, keep the working-tree content equal to HEAD or to the declared pendingSha256, then prepare again.');
  });
  await t.test('unverified documents', () => {
    assert.equal(reason('plan_documents_unverified').releaseCondition,
      'Declare the approved SHA-256 of the committed approved version of each document, obtain a revised approval when the committed content changed beyond progress records, or resolve the Git read failure, then prepare again.');
  });
  await t.test('capacity exhausted', () => {
    assert.equal(RELEASE_CONDITIONS.capacity_exhausted,
      'Close finished dispatches: record an observe completed, failed or cancelled event for native dispatches of this workflow, cancel reserved dispatches, run cleanup-dispatches with user approval for cleanupEligible dispatches of any workflow, use the ARC TUI force-finish, or raise max_concurrent_subagents. Started bridge and unknown dispatches keep their slots until the operator confirms termination.');
  });
  await t.test('stale reservation threshold', () => {
    assert.equal(DEFAULT_POLICY.staleReservedMs, 86400000);
  });
});

test('follow-up task Tester hold gives the approved release condition', () => {
  assert.equal(RELEASE_CONDITIONS.follow_up_task_tester,
    'This task corrects final findings and takes no mode: task Tester. Recheck final-test findings with a fresh mode: final Tester with finalScope recheck, and final-review findings with the final Reviewer.');
});

test('pair ownership hold gives the approved release condition', () => {
  assert.deepEqual(reason('pair_owns_dispatch'), {
    code: 'pair_owns_dispatch',
    releaseCondition: 'This dispatch belongs to an open pair; let the pair relay run it, or cancel the pair or the dispatch.',
  });
});
