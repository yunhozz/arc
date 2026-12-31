import {byDisplayOrder, runtimeRegistryOf} from './platform-registry.mjs';
import type {PlatformRegistry} from './platform-registry.mjs';
// Recorded Claude sandbox settings JSON that is written into the Claude profile.
type Dict=Record<string,any>;
export type RoutingPolicy={
  descendantSampleMs:number;descendantLimit:number;gates:Record<string,string>;claudeSandboxSettings:Dict|null;
  codexDelegationCallNames:readonly string[];desktopChecklist:Record<string,boolean>;roleTimeoutMinutes:Record<string,number>;
  heartbeatMs:number;supervisorLostMs:number;observeMaxWaitMs:number;observeWaitCapMs:number;briefMaxBytes:number;eventsMaxBytes:number;
  cancelGraceMs:number;lockRetryMs:number;leaseRetentionMs:number;staleReservedMs:number;probeTimeoutMs:number;
};
// Fixed policy values for composite role dispatch. G2 'escalation' means the bridge runs only with per-call user escalation approval on a Codex host; it is not a verified pass.
// GK2/GG2 'approval' means a Grok/Gemini host keeps its platform-default sandbox (off), runs in ask mode, and obtains user approval for each runtime command; it is not a verified pass.
// GK2 evidence: Grok 1.0.89, 2026-11-19, ask mode with the sandbox off.
// GK1 evidence: Grok 1.0.89, 2026-11-19, writing roles only, with mandatory ProfileApplied verification.
// GW1 (Codex) and GW2 (Claude Implementer and Tester) open the Windows sandbox; only 'pass' releases the hold.
// GW1 and GW2 evidence: gate G2 on a real PC, 2026-12-31, Windows 11 26H2 build 26300.10251, Codex CLI 0.180.0, Claude Code 2.1.358.
export const BRIDGE_GATE_RESULTS: Readonly<Record<string,string>> = Object.freeze({G1: 'pass', G2: 'escalation', G3: 'pass', G4: 'pass', G5: 'wide', G6: 'strict', G7: 'pass', G8: 'pass', GG1: 'fail', GG2: 'fail', GK1: 'pass', GK2: 'approval', GW1: 'pass', GW2: 'pass'});
export const HOST_SANDBOX_GATES: Readonly<Record<string,string>> = Object.freeze({grok: 'GK2', gemini: 'GG2'});
export const HOST_GATE_ALLOWED = Object.freeze(['pass', 'approval']);

// Codex 0.170.0, 2026-11-24, MI-1
export const CODEX_PROFILE_ARGS_FORM = 'B';
// Codex 0.170.0, 2026-11-24, MI-1
export const CODEX_PROFILE_SANDBOX_TYPE = 'workspace-write';
// Codex 0.170.0, 2026-11-24, MI-3
export const CODEX_PROFILE_GIT_ENTRIES = false;
// Codex 0.180.0, 2026-12-29, Windows 11 25H2 26200.9457, G1-6: sandbox types recorded in turn_context
export const CODEX_WINDOWS_SANDBOX_TYPES = Object.freeze({readOnly: 'read-only', profile: 'workspace-write'});
// Codex 0.180.0, 2026-12-29, Windows 11 25H2 26200.9457, G1-7: profile "none" entries deny reads
export const CODEX_WINDOWS_DENY_CREDENTIALS: boolean = true;

function deepFreeze<T extends object>(value:T):Readonly<T> {
  for (const nested of Object.values(value)) {
    if (nested !== null && typeof nested === 'object') deepFreeze(nested);
  }
  return Object.freeze(value);
}

// Claude 2.1.327, 2026-11-20, T0 M-C10/M-C11/M-C12/FINAL
// Claude 2.1.327, 2026-11-24, T0 부수 발견(Write 규칙 무효 경고) + MI-4
const RECORDED_CLAUDE_SANDBOX_SETTINGS = deepFreeze({
  permissions: {deny: ['Edit(./.git/**)']},
  sandbox: {
    enabled: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    failIfUnavailable: true,
    filesystem: {denyWrite: ['./.git']},
  },
});
const isRecordedObject = (value:unknown):value is Dict => value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
export const CLAUDE_SANDBOX_SETTINGS = BRIDGE_GATE_RESULTS.G1 === 'pass' && isRecordedObject(RECORDED_CLAUDE_SANDBOX_SETTINGS) ? RECORDED_CLAUDE_SANDBOX_SETTINGS : null;
/** G1 counts as passed only with an explicitly recorded settings object; otherwise the settings are null. */
export const effectiveClaudeSandboxSettings = (policy?:{gates?:Record<string,string>;claudeSandboxSettings?:unknown}|null) => policy?.gates?.G1 === 'pass' && isRecordedObject(policy.claudeSandboxSettings) ? policy.claudeSandboxSettings : null;
// Short names removed from the catalog; kept to verify assignments already recorded with them.
export const CATALOG_MODEL_ALIASES = Object.freeze(['fable', 'opus', 'sonnet', 'haiku']);
export const CODEX_DELEGATION_CALL_NAMES = Object.freeze(['spawn_agent', 'wait_agent']);
export const DESKTOP_CHECKLIST_PASSED: Readonly<Record<string,boolean>> = Object.freeze({'claude-desktop': false, 'codex-desktop': false});
export const ROLE_TIMEOUT_MINUTES = Object.freeze({arc_scouter: 20, arc_architect: 20, arc_planner: 20, arc_implementer: 60, arc_tester: 60, arc_reviewer: 20});
export const HEARTBEAT_MS = 5000;
export const SUPERVISOR_LOST_MS = 30000;
export const OBSERVE_MAX_WAIT_MS = 600000;
export const OBSERVE_WAIT_CAP_MS = 570000;
export const BRIEF_MAX_BYTES = 262144;
export const EVENTS_MAX_BYTES = 4194304;
export const CANCEL_GRACE_MS = 10000;
export const DESCENDANT_SAMPLE_MS = 1000;
export const DESCENDANT_LIMIT = 256;
export const LOCK_RETRY_MS = 2000;
export const LEASE_RETENTION_MS = 2592000000;
export const STALE_RESERVED_MS = 86400000;
export const PROBE_TIMEOUT_MS = 10000;

export const DEFAULT_POLICY = Object.freeze({
  descendantSampleMs: DESCENDANT_SAMPLE_MS,
  descendantLimit: DESCENDANT_LIMIT,
  gates: BRIDGE_GATE_RESULTS,
  claudeSandboxSettings: CLAUDE_SANDBOX_SETTINGS,
  codexDelegationCallNames: CODEX_DELEGATION_CALL_NAMES,
  desktopChecklist: DESKTOP_CHECKLIST_PASSED,
  roleTimeoutMinutes: ROLE_TIMEOUT_MINUTES,
  heartbeatMs: HEARTBEAT_MS,
  supervisorLostMs: SUPERVISOR_LOST_MS,
  observeMaxWaitMs: OBSERVE_MAX_WAIT_MS,
  observeWaitCapMs: OBSERVE_WAIT_CAP_MS,
  briefMaxBytes: BRIEF_MAX_BYTES,
  eventsMaxBytes: EVENTS_MAX_BYTES,
  cancelGraceMs: CANCEL_GRACE_MS,
  lockRetryMs: LOCK_RETRY_MS,
  leaseRetentionMs: LEASE_RETENTION_MS,
  staleReservedMs: STALE_RESERVED_MS,
  probeTimeoutMs: PROBE_TIMEOUT_MS
});

const cliEnvironments = byDisplayOrder().flatMap(({executionEnvironments}) => executionEnvironments)
  .filter(environment => environment.endsWith('-cli')).join(' or ');

export const PAIR_WAIT_GRACE_MS=300000;
export const PAIR_NATIVE_ABSENT_MS=300000;
export const PAIR_CONTROL_ACK_MS=10000;
export const PAIR_EXTEND_MAX_MINUTES=60;

export const RELEASE_CONDITIONS: Readonly<Record<string,string>> = Object.freeze({
  pair_owns_dispatch: 'This dispatch belongs to an open pair; let the pair relay run it, or cancel the pair or the dispatch.',
  follow_up_task_tester: 'This task corrects final findings and takes no mode: task Tester. Recheck final-test findings with a fresh mode: final Tester with finalScope recheck, and final-review findings with the final Reviewer.',
  activation_unverified: 'Verify the active configuration, all prepared markers, installed bytes, host limits and the shared lock, and inspect the lease records in <anchor home>/arc-role-dispatch for unreadable or corrupted files.',
  resume_unverified: 'Update ARC after verifying platform session resume against the recorded session UUID.',
  capability_not_verified: 'Update ARC to a release that verifies this platform capability.',
  cli_not_found: 'Install the target platform CLI and make it available on PATH.',
  cli_unsupported_launcher: 'Install the target platform CLI with a supported executable or npm launcher.',
  command_line_too_long: 'Shorten the command arguments or use shorter paths, then try again.',
  platform_sandbox_unmeasured: 'Route this role to a native platform or use Standalone.',
  windows_sandbox_unsupported: 'This Windows version does not provide the sandbox that Mixed delegation needs. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later. Otherwise route this role to a native platform or use Standalone.',
  windows_sandbox_check_failed: 'The sandbox check on this PC did not confirm the required isolation, so the role was not started. Update to Windows 11 24H2 build 26100.9278 or later, or 25H2 build 26200.9278 or later, and update the Codex CLI, then try again. Otherwise route this role to a native platform or use Standalone.',
  sandbox_cli_required: 'On Windows, Claude Implementer and Tester run commands inside the Codex CLI sandbox. Install the Codex CLI so that it is found on PATH. Signing in to Codex is not required.',
  cli_version_unsupported: 'Update Claude Code to 2.1.358 or later, then try again.',
  launcher_unavailable: 'Reinstall ARC with the Windows launcher and try again.',
  job_name_conflict: 'Retry the dispatch to create a new Windows Job.',
  scratch_unverified: 'Set TMPDIR (TEMP on Windows) to a local directory owned by the current user, then try again.',
  'Not Available': 'Install the target platform CLI so that it is found on PATH.',
  Unauthorized: 'Authenticate the target platform CLI.',
  Incomplete: 'Make the target platform CLI authentication status check complete successfully.',
  environment_unverified: `Desktop hosts are held in this release. If this session is not running inside a Desktop app (for example a terminal or IDE terminal session), declare a CLI environment (${cliEnvironments}) instead; otherwise use a CLI host or a later ARC update that changes the support status.`,
  host_sandbox_blocked: 'Allow the host to write the anchor home and keep a detached supervisor alive, with explicit user approval.',
  dispatch_start_unrecorded: 'The supervisor start was not recorded in the lease; the started supervisor was stopped and the worktree record restored as reported in startCleanup. Make the dispatch store in the anchor home writable, then run run-dispatch or resume again for the same dispatch, or cancel it.',
  capacity_exhausted: 'Close finished dispatches: record an observe completed, failed or cancelled event for native dispatches of this workflow, cancel reserved dispatches, run cleanup-dispatches with user approval for cleanupEligible dispatches of any workflow, use the ARC TUI force-finish, or raise max_concurrent_subagents. Started bridge and unknown dispatches keep their slots until the operator confirms termination.',
  allowed_paths_overlap: 'Wait until the started bridge dispatch whose allowedPaths overlap in the same worktree reaches a terminal state, resolving it first when it is unknown, or prepare a new dispatch with non-overlapping allowedPaths; then run or resume again.',
  permission_scope_unverified: 'Update ARC and verify enforcement of the role permissions and approved scope before starting.',
  native_profile_reload_unverified: 'Verify that the host session loaded the requested profile revision.',
  revision_changed: 'Re-run routing-status and prepare a new dispatch under the current revision.',
  legacy_role_resume_unsupported: 'Prepare a new arc_tester dispatch under the current routing revision.',
  legacy_role_arc_qa: 'Use arc_tester when preparing a new dispatch.',
  duplicate_dispatch: 'Use a new requestId, or finish the existing dispatch for the same workflow, task and role.',
  prior_native_lease_unobserved: 'An earlier native dispatch of this workflow was reserved but its start was never recorded. For each listed dispatch, record observe started with nativeAgentId and then completed or failed, or record cancelled if it never ran, then prepare again.',
  ui_evidence_required: 'Return the UI evidence block required for the declared UI surfaces. If the session can be resumed, resume the same dispatch and ask only for a final report with the complete block; otherwise prepare a new dispatch, or leave this dispatch failed.',
  invalid_request: 'Provide a valid request with exactly the documented keys.',
  plan_documents_uncommitted: 'Commit the approved planning documents so HEAD contains each of them with no staged change, keep the working-tree content equal to HEAD or to the declared pendingSha256, then prepare again.',
  plan_documents_unverified: 'Declare the approved SHA-256 of the committed approved version of each document, obtain a revised approval when the committed content changed beyond progress records, or resolve the Git read failure, then prepare again.',
  cooperative_assignment_missing: 'For approved Planned or Architectural documents, run cooperative `init`, record the approval and `prepare` an `assign-agent` intent for this task with the same paths, then prepare the dispatch again.',
  final_tester_required: 'Dispatch a fresh mode: final Tester after the last Implementer finished, let it complete (record the completed event for a native route), then prepare the final Reviewer again.',
  final_review_dispatch_active: 'Finish the listed Implementer or Tester dispatches of this workflow with observe or cancel, then prepare the final Reviewer again.',
  final_review_loop_active: 'The final Reviewer correction loop of this plan workflow has begun. Route final Reviewer findings through Implementer → Reviewer recheck without a mode: final Tester; do not prepare or resume a mode: final Tester in this workflow.',
  final_review_reserved: 'A Reviewer of this workflow is reserved but not started. Cancel that reservation (observe cancelled for a native route, cancel for a bridge route), resume the mode: final Tester, and prepare the Reviewer again after the Tester completes.',
  final_scope_mismatch: 'Declare the finalScope that matches the workflow: initial for the first mode: final Tester, or its replacement while none has completed; shard for a fresh shard Tester of the approved full regression before any fix; recheck for a fresh recheck after a fix. After a fix, never resume a mode: final Tester; prepare a fresh one with finalScope recheck.',
  permission_scope_mismatch: 'Inspect the recorded permission mismatch before dependent work.',
  model_effort_mismatch: 'Inspect the observed model and effort against the requested values.',
  auth_rejected: 'Authenticate the target platform CLI.',
  model_rejected: 'Choose a model the target platform accepts.',
  effort_rejected: 'Choose an effort the target platform accepts.',
  permission_violation_observed: 'Reconcile the observed changes before dependent work.',
  delegation_observed: 'Reconcile the observed delegation before dependent work.',
  invalid_output: 'Inspect the dispatch record; the CLI produced no usable result.',
  execution_failed: 'Inspect the dispatch record for the abnormal exit.',
  timeout: 'Inspect the dispatch record and decide whether to resume or start a new dispatch.',
  execution_identity_unverified: 'Verify the assignment-to-execution identity before observing or resuming.',
  terminal_state_unverified: 'Inspect the supervisor and child process state; the slot stays occupied.',
  model_effort_unverified: 'Provide a trusted observer for the requested model and effort.'
});
/** Codes whose user message a Windows sandbox hold carries. */
export const WINDOWS_SANDBOX_HOLD_CODES: readonly string[] = Object.freeze([
  'platform_sandbox_unmeasured', 'windows_sandbox_unsupported', 'windows_sandbox_check_failed', 'sandbox_cli_required', 'cli_version_unsupported',
]);
export const reason = (code:string) => {
  if (!Object.hasOwn(RELEASE_CONDITIONS, code)) throw Error(`Unknown reason code: ${code}`);
  return {code, releaseCondition: RELEASE_CONDITIONS[code]};
};
export type RoutingReason = ReturnType<typeof reason>;
export const profileName = (platform:string, role:string, options?:{runtimePlatforms?:PlatformRegistry}) => runtimeRegistryOf(options).getPlatform(platform)!.profile.routingName(role);
export const revisionTag = (revision:unknown) => `[arc-routing rev ${revision}]`;
export const revisionBodyLine = (revision:unknown) => `ARC routing revision: \`${revision}\`. Write \`arc-routing rev: ${revision}\` as the first line of your final report.`;

export function capabilityReasons({hostPlatform, targetPlatform, route, runtimePlatforms}:{hostPlatform:unknown; targetPlatform:unknown; route?:string; runtimePlatforms?:PlatformRegistry}) {
  const registry = runtimeRegistryOf({runtimePlatforms});
  const host = registry.getPlatform(hostPlatform), target = registry.getPlatform(targetPlatform);
  return host?.capabilities.compositeHost.state === 'verified'
    && target?.capabilities.compositeRole.state === 'verified'
    && (route !== 'bridge' || target?.capabilities.bridge.state === 'verified') ? [] : ['capability_not_verified'];
}

export function hostGateReasons({hostPlatform, policy = DEFAULT_POLICY}:{hostPlatform:string; policy?:RoutingPolicy}) {
  if (!Object.hasOwn(HOST_SANDBOX_GATES, hostPlatform)) return [];
  const gates = policy.gates ?? BRIDGE_GATE_RESULTS;
  return HOST_GATE_ALLOWED.includes(gates[HOST_SANDBOX_GATES[hostPlatform]]) ? [] : ['host_sandbox_blocked'];
}

export function bridgeGateReasons({platform, role, hostPlatform, policy = DEFAULT_POLICY}:{platform:string; role:string; hostPlatform:string; policy?:RoutingPolicy}) {
  const gates = policy.gates ?? BRIDGE_GATE_RESULTS, codes = [];
  if (platform === 'claude' && (role === 'arc_implementer' || role === 'arc_tester') && effectiveClaudeSandboxSettings({gates, claudeSandboxSettings: policy.claudeSandboxSettings}) === null) codes.push('permission_scope_unverified');
  if (platform === 'gemini' && (role === 'arc_implementer' || role === 'arc_tester') && gates.GG1 !== 'pass') codes.push('permission_scope_unverified');
  if (platform === 'grok' && (role === 'arc_implementer' || role === 'arc_tester') && gates.GK1 !== 'pass') codes.push('permission_scope_unverified');
  codes.push(...hostGateReasons({hostPlatform, policy}));
  if (platform === 'codex' && gates.G4 === 'fail') codes.push('permission_scope_unverified');
  if (hostPlatform === 'codex' && gates.G2 === 'fail') codes.push('host_sandbox_blocked');
  return [...new Set(codes)];
}
export function environmentReasons(executionEnvironment:unknown, policy:RoutingPolicy = DEFAULT_POLICY) {
  const checklist = policy.desktopChecklist ?? DESKTOP_CHECKLIST_PASSED;
  return typeof executionEnvironment === 'string' && executionEnvironment.endsWith('-desktop') && checklist[executionEnvironment] !== true ? ['environment_unverified'] : [];
}
/** route is 'native' or 'bridge'; requested optionally carries the requested model and effort for the claims. */
export function initialClaims(route:string, policy:RoutingPolicy = DEFAULT_POLICY, requested:{model?:unknown; effort?:unknown} = {}) {
  void policy;
  const attested = (source:string) => ({level: 'operator-attested', source});
  if (route === 'native') return {
    identity: attested('orchestrator'),
    model: {...attested('orchestrator'), requested: requested.model ?? null},
    effort: {...attested('orchestrator'), requested: requested.effort ?? null},
    permissions: {...attested('prompt-contract'), details: 'Role permissions are a prompt contract, not enforced by ARC.'},
    terminal: attested('orchestrator')
  };
  const unverified = {level: 'unverified', source: 'none'};
  return {
    identity: {...unverified}, model: {...unverified, requested: requested.model ?? null}, effort: {...unverified, requested: requested.effort ?? null},
    permissions: {...unverified, details: null}, terminal: {...unverified}
  };
}
