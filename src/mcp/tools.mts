import crypto from 'node:crypto';
import fs from 'node:fs';
import {availableParallelism} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker} from 'node:worker_threads';
import {PLATFORMS, runtimeCorePaths} from './config.mjs';
import type {McpConfig, Platform} from './config.mjs';

type ToolField = 'required' | 'optional' | null;
type ToolFields = Record<'workflow' | 'slug' | 'input', ToolField>;
type StatusView = 'summary' | 'full' | 'compact';
const DECISION_VIEWS: readonly StatusView[] = Object.freeze(['summary', 'full']);
const STATUS_VIEWS: readonly StatusView[] = Object.freeze(['summary', 'full', 'compact']);

interface ToolDefinition extends ToolFields {
  readonly name: string;
  readonly command: string;
  readonly view: false | readonly StatusView[];
  readonly description?: string;
}

export interface ToolParams {
  platform: Platform;
  cwd: string;
  workflow?: string;
  slug?: string;
  input?: Record<string, unknown>;
  view?: StatusView;
  items?: unknown;
  steps?: unknown;
}

interface RuntimeRequest {
  command: string;
  cwd: string;
  workflowId?: string;
  slug?: string;
  input?: unknown;
}

interface RuntimeModule {
  executeWorkflowRequest(request: RuntimeRequest, options: {env: Record<string, string>}): Promise<unknown>;
}

export type RuntimeLoader<T = RuntimeModule> = (() => T | Promise<T>) & {loadedRuntimeHash?: () => string | null};
export type ServerError = 'server_disabled' | 'platform_not_configured' | 'runtime_unavailable'
  | 'runtime_version_mismatch' | 'runtime_threw' | 'runtime_output_invalid' | 'management_unavailable' | 'management_threw';

export interface CoreManifest {
  schema: 1;
  packageVersion: string;
  runtimeHash: string;
  policyHash: string;
  files: Record<string, string>;
}
export type RuntimeCoreState = {state: 'ready'; manifest: CoreManifest} | {state: 'missing' | 'invalid'; manifest: null};
type DenyReason = 'mcp_long_wait_unsupported';

export interface ResponseMeta {
  exitCode: number | null;
  serverError: ServerError | null;
}

interface ToolHandlerOptions {
  readConfig: () => Pick<McpConfig, 'enabled' | 'homes' | 'env'> & {packageVersion?: unknown};
  loadRuntime?: RuntimeLoader;
  readCore?: (userHome: string) => RuntimeCoreState;
  userHome: string;
  onCall?: ((event: ResponseMeta & {tool: string; platform: Platform}) => void) | null;
  observeWaitLimitMs?: Readonly<Record<Platform, number>>;
  now?: () => number;
}

function defineTool(command: string,
  {workflow = 'required', slug = null, input = 'required', view = false, description}:
    Partial<ToolFields> & {view?: ToolDefinition['view']; description?: string} = {}): ToolDefinition {
  return Object.freeze({
    name: 'arc_' + command.replaceAll(/[- ]/g, '_'),
    command,
    workflow,
    slug,
    input,
    view,
    ...(description === undefined ? {} : {description}),
  });
}

// Measured 2026-12-16: claude 2.1.348 ok<=55s first-fail=90s; codex 0.178.0 ok<=180s first-fail=300s; gemini 0.74.0 unmeasured (client rejected before any tool call: no longer supported for Gemini Code Assist for individuals) (0); grok unsupported (0).
export const OBSERVE_WAIT_LIMIT_MS: Readonly<Record<Platform, number>> = Object.freeze({claude: 49000, codex: 162000, gemini: 0, grok: 0});

const VIEW_SENTENCE = 'Use view "summary" (default) to omit proposedTransition from allow results or "full" for the complete runtime result. ' +
  'A repeated requestId returns a replay hold, so request "full" on the first call.';
const viewDescription = (first: string) => first + ' ' + VIEW_SENTENCE;

export const TOOLS = Object.freeze([
  defineTool('init'),
  defineTool('record', {view: DECISION_VIEWS, description: viewDescription('Record workflow evidence.')}),
  defineTool('status', {
    input: null,
    view: STATUS_VIEWS,
    description: 'Get workflow status. Use view "summary" (default) for key workflow details, "compact" for the decision, revision, target head and branch, open unresolved entries, in-progress intents, open findings, task statuses and change fingerprints, or "full" for the complete runtime result.',
  }),
  defineTool('reconcile', {view: DECISION_VIEWS, description: viewDescription('Reconcile an operation result with observed evidence.')}),
  defineTool('prepare', {view: DECISION_VIEWS, description: viewDescription('Prepare a workflow operation.')}),
  defineTool('result', {view: DECISION_VIEWS, description: viewDescription('Record an operation result.')}),
  defineTool('routing-status', {workflow: 'optional'}),
  defineTool('prepare-dispatch'),
  defineTool('run-dispatch'),
  defineTool('observe'),
  defineTool('resume'),
  defineTool('cancel'),
  defineTool('cleanup-dispatches', {workflow: 'optional', input: 'optional'}),
  defineTool('start-host-service'),
  defineTool('ui-skills', {workflow: null, description: 'Prepare UI skill materials for an Implementer or final-mode Tester, or check the returned UI evidence. Read-only.'}),
  defineTool('pair-open'),
  defineTool('pair-status'),
  defineTool('pair-control'),
  defineTool('handoff-record write', {workflow: null, slug: 'required'}),
  defineTool('handoff-record save-revision', {workflow: null, slug: 'required'}),
]);

const toolsByName = new Map(TOOLS.map(tool => [tool.name, tool]));

export const STATUS_BATCH_TOOL = Object.freeze({
  name: 'arc_status_batch',
  description: 'Get status for 1–20 workflows. Use view "summary" (default), "compact" or "full".',
} as const);

const BATCH_MAX_STEPS = 10;
export const BATCH_TOOLS: readonly string[] = Object.freeze([
  'arc_handoff_record_write', 'arc_init', 'arc_record', 'arc_prepare', 'arc_result', 'arc_reconcile',
  'arc_prepare_dispatch', 'arc_run_dispatch', 'arc_resume', 'arc_observe', 'arc_pair_open',
]);

export const BATCH_TOOL = Object.freeze({
  name: 'arc_batch',
  description: 'Run 1–10 ARC calls that are already decided, in order, and stop at the first one that is not allowed. ' +
    'Use "$revision" as expectedRevision for the revision of the previous record step and "$dispatchId:<n>" for the dispatch that step n prepared. ' +
    'If the response is lost or stopped.uncertain is true, check the state before you send only the remaining steps.',
} as const);

/** The time that the last started step may still need inside the longest host call. */
const BATCH_LAST_STEP_MS = 15000;
const MEASURED_WAIT_LIMITS = Object.values(OBSERVE_WAIT_LIMIT_MS).filter(limit => limit > 0);

/** An unmeasured platform gets the shortest measured limit. */
export function batchTimeLimitMs(platform: Platform) {
  return (OBSERVE_WAIT_LIMIT_MS[platform] || Math.min(...MEASURED_WAIT_LIMITS)) - BATCH_LAST_STEP_MS;
}

export function batchInputSchema() {
  return {
    type: 'object' as const, additionalProperties: false as const, required: ['platform', 'cwd', 'workflow', 'steps'],
    properties: {
      platform: {enum: [...PLATFORMS]}, cwd: {type: 'string', minLength: 1}, workflow: {type: 'string'},
      steps: {type: 'array', items: {type: 'object'}},
    },
  };
}

export function statusBatchInputSchema() {
  return {
    type: 'object' as const, additionalProperties: false as const, required: ['platform', 'cwd', 'items'],
    properties: {
      platform: {enum: [...PLATFORMS]}, cwd: {type: 'string', minLength: 1},
      items: {type: 'array', items: {type: 'object'}}, view: {enum: [...STATUS_VIEWS]},
    },
  };
}

type SchemaProperty = {enum: (Platform | StatusView)[]} | {type: 'string'; minLength?: number} | {type: 'object'};

export function toolInputSchema(tool: ToolDefinition) {
  const required = ['platform', 'cwd'];
  const properties: Record<string, SchemaProperty> = {
    platform: {enum: [...PLATFORMS]}, cwd: {type: 'string', minLength: 1},
  };
  for (const key of ['workflow', 'slug', 'input'] as const) {
    if (tool[key] === null) continue;
    properties[key] = {type: key === 'input' ? 'object' : 'string'};
    if (tool[key] === 'required') required.push(key);
  }
  if (tool.view) properties.view = {enum: [...tool.view]};
  return {type: 'object' as const, additionalProperties: false, required, properties};
}

export interface InputGuide {
  readonly type: 'object';
  readonly additionalProperties?: false;
  readonly unevaluatedProperties?: true;
  readonly required?: readonly string[];
  readonly properties: Readonly<Record<string, object>>;
}

// Guide for the input of one command. It only advertises the fields; the runtime stays the judge of the input.
export function inputGuide(required: Record<string, object>, optional: Record<string, object> = {},
  {open = false}: {open?: boolean} = {}): InputGuide {
  const names = Object.keys(required);
  return {
    // fastmcp adds additionalProperties: false to nested object nodes with properties, and unevaluatedProperties: true keeps the node open.
    type: 'object',
    ...(open ? {unevaluatedProperties: true as const} : {additionalProperties: false as const}),
    ...(names.length ? {required: names} : {}),
    properties: {...required, ...optional},
  };
}

export const PLATFORM_FIELD: {readonly enum: readonly Platform[]} = {enum: [...PLATFORMS]};
const REQUEST_ID = {type: 'string', minLength: 1, maxLength: 128};
const REVISION = {type: 'integer', minimum: 0};
const SHORT = {type: 'string', minLength: 1, maxLength: 256};
const DISPATCH_ID = {type: 'string', minLength: 1, maxLength: 128};
const TEXT = {type: 'string', minLength: 1};
const OBJECT = {type: 'object'};
const EXECUTION_ENVIRONMENT = {enum: ['codex-cli', 'codex-desktop', 'claude-cli', 'claude-desktop', 'gemini-cli', 'grok-cli']};
const ROUTE = {hostPlatform: PLATFORM_FIELD, executionEnvironment: EXECUTION_ENVIRONMENT};
const RESULT_GUIDE = inputGuide({requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT, intentId: TEXT, result: OBJECT});

export const INPUT_GUIDES: Readonly<Record<string, InputGuide>> = Object.freeze({
  arc_status_batch: inputGuide({workflow: {type: 'string'}}, {
    cwd: {type: 'string', description: 'Defaults to the top-level cwd.'},
  }),
  arc_init: inputGuide({mode: {enum: ['plan']}, actor: OBJECT, selection: OBJECT}, {planningDepth: {enum: ['Planned', 'Architectural']}}),
  arc_record: inputGuide({requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT, evidence: OBJECT}),
  arc_reconcile: RESULT_GUIDE,
  arc_prepare: inputGuide({
    requestId: REQUEST_ID, expectedRevision: REVISION, actor: OBJECT,
    operation: {enum: ['check', 'review', 'assign-agent', 'accept', 'commit', 'planner-call', 'push', 'merge', 'deploy', 'publish']},
  }, {
    taskId: {...TEXT, description: 'Omit for a final review.'},
    arguments: {type: 'object', description: 'Operation-specific arguments.'},
  }),
  arc_result: RESULT_GUIDE,
  arc_routing_status: inputGuide(ROUTE),
  arc_prepare_dispatch: inputGuide({
    ...ROUTE,
    role: {enum: ['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer']},
    expectedRevision: {...SHORT, description: 'Routing revision string.'},
    requestId: SHORT, taskId: SHORT,
  }, {
    allowedPaths: {
      type: 'array', items: {type: 'string'},
      description: 'Worktree-relative paths. Required for arc_implementer, optional for arc_tester, otherwise not allowed.',
    },
    toolAccess: OBJECT,
    planRef: {type: 'object', description: 'Required for arc_implementer only.'},
    mode: {enum: ['task', 'final', 'baseline'], description: 'Required for arc_tester only.'},
    finalScope: {enum: ['initial', 'shard', 'recheck'], description: 'Required for arc_tester with mode final only.'},
    uiSurfaces: {type: 'array', items: {enum: ['web', 'app', 'terminal', 'none']}, description: 'Required for arc_implementer and arc_tester only. Use ["none"] for work without UI. arc_tester accepts other values only with mode final and finalScope initial or recheck.'},
  }),
  arc_run_dispatch: inputGuide({...ROUTE, dispatchId: DISPATCH_ID, brief: {type: 'string'}}),
  arc_observe: inputGuide({...ROUTE, dispatchId: DISPATCH_ID}, {
    waitMs: {type: 'integer', minimum: 0, maximum: 600000, description: 'Bridge dispatches only. Above the platform limit use the CLI.'},
    event: {enum: ['started', 'completed', 'failed', 'cancelled'], description: 'Native dispatches only, where it is required.'},
    nativeAgentId: {...SHORT, description: 'Required with event started only. Use the agent ID returned by the spawn; a placeholder such as pending is denied.'},
    uiEvidence: {type: 'object', description: 'Native UI dispatches with event completed only, where it is required.'},
  }),
  arc_pair_open: inputGuide({
    ...ROUTE, requestId: DISPATCH_ID, kind: {enum: ['task-fix', 'final-test-fix', 'review-fix', 'draft-questions', 'review-observation']}, recordMode: {enum: ['cooperative', 'pair-only']},
    taskId: TEXT, delegatedBy: OBJECT, members: {type: 'array', items: OBJECT},
  }, {
    criteria: {type: 'array', items: OBJECT, description: 'Required for the fix kinds, not allowed for draft-questions and review-observation.'},
    checks: {type: 'array', items: OBJECT, description: 'Required for the fix kinds and review-observation, not allowed for draft-questions.'},
    allowedPaths: {type: 'array', items: TEXT, description: 'Worktree-relative paths. An existing directory ends with "/", a file does not. Required for the fix kinds, not allowed for draft-questions and review-observation.'},
    findings: {type: 'array', items: OBJECT, description: 'Required for final-test-fix and review-fix: [{id, severity, verifyVia?}] with severity critical, high, medium or low. verifyVia is tester or direct, for a review-fix with recordMode pair-only.'},
    references: {type: 'array', items: OBJECT, description: 'Required for draft-questions and review-observation: the approved documents as [{path, version, sha256}]. Empty only without an arc_architect answerer.'},
    questionScope: {type: 'object', description: 'Required for draft-questions: {directories, web, checkIds}. directories are worktree-relative and not empty with an arc_scouter, web is a boolean, checkIds is []. Required for review-observation: directories is [], web is false and checkIds holds one or more IDs of checks.'},
    limits: {type: 'object', description: 'Not allowed for review-observation.'}, previousPairId: TEXT,
  }),
  arc_pair_status: inputGuide({}, {
    pairIds: {type: 'array', items: TEXT}, view: TEXT, waitMs: {type: 'integer', minimum: 0, maximum: 570000},
  }),
  arc_pair_control: inputGuide({
    pairId: TEXT, requestId: DISPATCH_ID, action: {enum: ['pause', 'resume', 'attach', 'reissue_token', 'cancel']},
  }, {role: TEXT, note: TEXT, extendMinutes: {type: 'integer', minimum: 1, maximum: 60}, dispatchId: DISPATCH_ID, agentId: TEXT}),
  arc_resume: inputGuide({...ROUTE, dispatchId: DISPATCH_ID, brief: {type: 'string'}}),
  arc_cancel: inputGuide({...ROUTE, dispatchId: DISPATCH_ID}),
  arc_cleanup_dispatches: inputGuide({
    ...ROUTE, approvalRef: SHORT, dispatches: {type: 'array', minItems: 1, maxItems: 20, items: {type: 'object'}},
  }),
  arc_start_host_service: inputGuide({...ROUTE, dispatchId: DISPATCH_ID}),
  arc_ui_skills: inputGuide({
    hostPlatform: PLATFORM_FIELD,
    role: {enum: ['arc_implementer', 'arc_tester']},
    uiSurfaces: {type: 'array', items: {enum: ['web', 'app', 'terminal', 'none']}, minItems: 1, uniqueItems: true},
  }, {
    allowedPaths: {type: 'array', items: {type: 'string'}},
    uiEvidence: {type: ['object', 'null']},
    mode: {enum: ['task', 'final', 'baseline']},
    finalScope: {enum: ['initial', 'shard', 'recheck']},
  }),
  arc_handoff_record_write: inputGuide({content: TEXT}, {}, {open: true}),
  arc_handoff_record_save_revision: inputGuide({sourcePath: {type: 'string'}, contentHash: {type: 'string'}, name: {type: 'string'}}),
});

export function batchGuideSchema() {
  const schema = batchInputSchema();
  return {...schema, properties: {...schema.properties, steps: {
    ...schema.properties.steps, minItems: 1, maxItems: BATCH_MAX_STEPS,
    items: inputGuide({tool: {enum: [...BATCH_TOOLS]}, input: OBJECT}, {slug: TEXT, view: {enum: [...DECISION_VIEWS]}}),
    description: 'Each input is the input of that tool. slug is only for arc_handoff_record_write.',
  }}};
}

// Same schema as the checking one, with only properties.input replaced by the guide.
export function guideSchema<T extends {properties: object}>(check: T, input: InputGuide | undefined): T {
  return input ? {...check, properties: {...check.properties, input}} : check;
}

export function toolGuideSchema(tool: ToolDefinition) {
  return guideSchema(toolInputSchema(tool), INPUT_GUIDES[tool.name]);
}

// Same module order as COOPERATIVE_RUNTIME_MODULES in lib/runtime/bootstrap.mjs. The server copy has no lib/runtime, so
// a test compares this list with the installer's.
export const RUNTIME_CORE_MODULES: readonly string[] = Object.freeze([
  'cli.mjs', 'command.mjs', 'bootstrap.mjs', 'cooperative-schema.mjs', 'cooperative.mjs', 'evaluate.mjs',
  'scope.mjs', 'store.mjs', 'git-evidence.mjs', 'assignment.mjs', 'verification.mjs', 'acceptance.mjs', 'external.mjs',
  'schema.mjs', 'operations.mjs', 'gate.mjs', 'adapters/codex.mjs', 'adapters/claude.mjs', 'capabilities.mjs',
  'identity.mjs', 'git-query.mjs', 'target-preparation.mjs',
  'local-cli.mjs', 'role-routing-config.mjs', 'role-routing.mjs', 'role-bridge.mjs',
  'role-dispatch-policy.mjs', 'role-dispatch-store.mjs', 'role-bridge-args.mjs', 'role-observe.mjs',
  'role-supervisor.mjs', 'platform-registry.mjs', 'gemini-stream.mjs', 'grok-stream.mjs', 'grok-sandbox.mjs',
  'tool-access.mjs', 'host-native.mjs', 'host-path.mjs', 'host-service.mjs',
  'native-host-service.mjs', 'ui-evidence.mjs', 'ui-skills.mjs', 'pair-store.mjs', 'pair-reference.mjs', 'pair-relay.mjs', 'pair-service.mjs',
  'windows-sandbox.mjs', 'sandbox-command-server.mjs',
]);

const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const digest = (bytes: Buffer) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');

function validRelative(rel: string) {
  return rel !== '' && rel !== 'core.json' && !rel.includes('\\') && !rel.includes('\0') &&
    rel.split('/').every(part => part && part !== '.' && part !== '..');
}

function validManifest(manifest: unknown): manifest is CoreManifest {
  if (!isRecord(manifest)) return false;
  const keys = Object.keys(manifest);
  if (keys.length !== 5 || !['schema', 'packageVersion', 'runtimeHash', 'policyHash', 'files'].every(key => keys.includes(key))) {
    return false;
  }
  if (manifest.schema !== 1 || typeof manifest.packageVersion !== 'string' || !manifest.packageVersion) return false;
  if (typeof manifest.runtimeHash !== 'string' || !HASH_PATTERN.test(manifest.runtimeHash) ||
      typeof manifest.policyHash !== 'string' || !HASH_PATTERN.test(manifest.policyHash)) return false;
  const files = manifest.files;
  return isRecord(files) &&
    Object.entries(files).every(([rel, hash]) => validRelative(rel) && typeof hash === 'string' && HASH_PATTERN.test(hash));
}

function walk(root: string, prefix = ''): string[] {
  const names: string[] = [];
  for (const entry of fs.readdirSync(path.join(root, prefix), {withFileTypes: true})) {
    const rel = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) names.push(...walk(root, rel));
    else if (entry.isFile()) names.push(rel);
    else throw new Error('Unsafe runtime core entry');
  }
  return names;
}

// Same judgment as readRuntimeCore in lib/installer/runtime-core.mjs; the server copy cannot import the installer.
export function readRuntimeCoreState(userHome: string): RuntimeCoreState {
  const {root, manifest: manifestFile} = runtimeCorePaths(userHome);
  const missing = {state: 'missing', manifest: null} as const;
  const invalid = {state: 'invalid', manifest: null} as const;
  let stat;
  try {
    stat = fs.lstatSync(root);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? missing : invalid;
  }
  if (!stat.isDirectory()) return invalid;
  try {
    const manifest: unknown = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    if (!validManifest(manifest)) return invalid;
    const present = walk(root).filter(rel => rel !== 'core.json');
    if (present.some(rel => (rel.endsWith('.mjs') || rel.startsWith('native/')) && !Object.hasOwn(manifest.files, rel))) {
      return invalid;
    }
    const contents = new Map<string, Buffer>();
    for (const [rel, hash] of Object.entries(manifest.files)) {
      const file = path.join(root, rel);
      if (!fs.lstatSync(file).isFile()) return invalid;
      const data = fs.readFileSync(file);
      if (digest(data) !== hash) return invalid;
      contents.set(rel, data);
    }
    const policy = contents.get('role-policy.json');
    if (!policy || digest(policy) !== manifest.policyHash) return invalid;
    const modules: Buffer[] = [];
    for (const name of RUNTIME_CORE_MODULES) {
      const data = contents.get(name);
      if (!data) return invalid;
      modules.push(data);
    }
    if (digest(Buffer.concat(modules)) !== manifest.runtimeHash) return invalid;
    return {state: 'ready', manifest};
  } catch {
    return invalid;
  }
}

export function createRuntimeLoader<T = RuntimeModule>(
  {userHome, entry = 'command', requiredExports = ['executeWorkflowRequest'], importModule = url => import(url as unknown as string)}:
    {userHome: string; entry?: 'command' | 'pairService'; requiredExports?: readonly string[]; importModule?: (url: URL) => unknown},
) {
  let runtime: Promise<T> | undefined;
  let loadedHash: string | null = null;
  const load = () => {
    if (!runtime) {
      const url = pathToFileURL(runtimeCorePaths(userHome)[entry]);
      loadedHash = readRuntimeCoreState(userHome).manifest?.runtimeHash ?? null;
      runtime = Promise.resolve().then(() => importModule(url)).then((module: unknown) => {
        const exported = module as Record<string, unknown> | undefined;
        for (const name of requiredExports) {
          if (typeof exported?.[name] !== 'function') throw new TypeError(`Missing ${name} export`);
        }
        return module as T;
      });
      runtime.catch(() => { runtime = undefined; loadedHash = null; });
    }
    return runtime;
  };
  return Object.assign(load, {loadedRuntimeHash: () => loadedHash});
}

export function toolResponse(payload: object, {exitCode = null, serverError = null}: Partial<ResponseMeta>) {
  return {
    content: [{type: 'text' as const, text: JSON.stringify(payload)}],
    isError: serverError !== null,
    meta: {exitCode, serverError},
  };
}

export function serverFailure(code: ServerError, message: string) {
  return toolResponse({serverError: {code, message}}, {serverError: code});
}

// The published-core checks shared by the HTTP and pair servers.
export function createCoreGuard<T>({userHome, readCore, runtimeLoader}: {
  userHome: string; readCore: (userHome: string) => RuntimeCoreState; runtimeLoader: RuntimeLoader<T>;
}) {
  function check(packageVersion: unknown) {
    const core = readCore(userHome);
    if (core.state !== 'ready') return serverFailure('runtime_unavailable', 'The ARC runtime core is not available.');
    const mismatch = () => serverFailure('runtime_version_mismatch',
      'The ARC runtime core changed after this server started. Restart the ARC MCP server.');
    if (core.manifest.packageVersion !== packageVersion) return mismatch();
    const loadedHash = runtimeLoader.loadedRuntimeHash?.() ?? null;
    if (loadedHash !== null && loadedHash !== core.manifest.runtimeHash) return mismatch();
    return core;
  }

  async function load(packageVersion: unknown) {
    const core = check(packageVersion);
    if ('content' in core) return core;
    try {
      return {runtime: await runtimeLoader()};
    } catch {
      return serverFailure('runtime_unavailable', 'Unable to load the configured ARC runtime.');
    }
  }

  return {check, load};
}

export function cliResult(exitCode: number, result: unknown) {
  return toolResponse({exitCode, result}, {exitCode});
}

function deny(params: ToolParams, reasonCode: DenyReason, message: string, extra: Record<string, unknown> = {}) {
  return cliResult(2, {workflowId: params.workflow ?? null, decision: 'deny', reasonCode, message, ...extra});
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeRuntimeResponse(response: unknown) {
  const invalid = () => ({
    serverError: {code: 'runtime_output_invalid' as const, message: 'Expected one JSON object line from the ARC runtime.'},
  });
  try {
    if (!isRecord(response)) return invalid();
    const {exitCode, result} = response;
    if (typeof exitCode !== 'number' || !Number.isInteger(exitCode) || exitCode < 0 || exitCode > 3 || !isRecord(result)) {
      return invalid();
    }
    const normalized: unknown = JSON.parse(JSON.stringify(result));
    return isRecord(normalized) ? {exitCode, result: normalized} : invalid();
  } catch {
    return invalid();
  }
}

async function runRuntime(runtime: RuntimeModule, request: RuntimeRequest, env: Record<string, string>) {
  let response: unknown;
  try {
    response = await runtime.executeWorkflowRequest(request, {env});
  } catch {
    return {serverError: {code: 'runtime_threw' as const, message: 'The ARC runtime threw an exception.'}};
  }
  return normalizeRuntimeResponse(response);
}

const STATUS_WORKER_CODE = `
  const {parentPort, workerData} = require('node:worker_threads');
  let runtime;
  async function execute({request, env}) {
    runtime ??= import(workerData);
    const {executeWorkflowRequest} = await runtime;
    const response = await executeWorkflowRequest(request, {env});
    try {
      parentPort.postMessage(response);
    } catch {
      parentPort.postMessage(undefined);
    }
  }
  parentPort.on('message', job => {
    execute(job).catch(error => queueMicrotask(() => { throw error; }));
  });
`;

interface StatusJob {
  request: RuntimeRequest;
  env: Record<string, string>;
  resolve: (response: unknown) => void;
  reject: (error: Error) => void;
}

function createStatusPool(userHome: string, runtimeHash: string) {
  const commandUrl = pathToFileURL(runtimeCorePaths(userHome).command).href;
  const capacity = Math.min(4, availableParallelism());
  const workers = new Map<Worker, StatusJob | null>();
  const queue: StatusJob[] = [];
  let closed = false;

  function dispatch() {
    for (const [worker, active] of workers) {
      if (active) continue;
      const job = queue.shift();
      if (!job) break;
      workers.set(worker, job);
      try {
        worker.postMessage({request: job.request, env: job.env});
      } catch {
        void worker.terminate();
      }
    }
  }

  function fill() {
    while (workers.size < capacity && !closed) {
      let worker: Worker;
      try {
        worker = new Worker(STATUS_WORKER_CODE, {eval: true, workerData: commandUrl});
      } catch (error) {
        if (workers.size === 0) {
          for (const job of queue.splice(0)) job.reject(error as Error);
        }
        break;
      }
      workers.set(worker, null);
      worker.on('message', response => {
        const job = workers.get(worker);
        if (!job) return;
        workers.set(worker, null);
        job.resolve(response);
        dispatch();
      });
      // An uncaught worker error is followed by exit, which settles the active job.
      worker.on('error', () => {});
      worker.on('exit', code => {
        workers.get(worker)?.reject(new Error(`Status worker exited (${code})`));
        workers.delete(worker);
        fill();
        dispatch();
      });
      worker.unref();
    }
  }

  let closing: Promise<void> | undefined;
  return {
    runtimeHash,
    executeWorkflowRequest(request: RuntimeRequest, {env}: {env: Record<string, string>}) {
      return new Promise<unknown>((resolve, reject) => {
        if (closed) {
          reject(new Error('Status worker pool is closed'));
          return;
        }
        queue.push({request, env, resolve, reject});
        fill();
        dispatch();
      });
    },
    close() {
      closed = true;
      const error = new Error('Status worker pool is closed');
      for (const job of queue.splice(0)) job.reject(error);
      closing ??= Promise.all([...workers.keys()].map(worker => worker.terminate())).then(() => {});
      return closing;
    },
  };
}

function pick(source: Record<string, unknown>, keys: readonly string[]) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]));
}

function pickLists(source: Record<string, unknown>, lists: Record<string, readonly string[]>): Record<string, unknown> {
  const selected: Record<string, unknown> = {};
  for (const [key, fields] of Object.entries(lists)) {
    const list = source[key];
    if (!Object.hasOwn(source, key) || !Array.isArray(list)) continue;
    let entries = list.filter(isRecord);
    if (key === 'intents') {
      entries = entries.filter(({status}) => status === 'prepared' || status === 'unknown' || status === 'mismatch');
    }
    if (key === 'findings') entries = entries.filter(entry => entry.status !== 'closed');
    selected[key] = entries.map(entry => pick(entry, fields));
  }
  return selected;
}

export function summarizeStatus(result: unknown): unknown {
  if (!isRecord(result) || !Object.hasOwn(result, 'state') || !isRecord(result.state)) return result;

  const source = result.state;
  const state = pick(source, ['mode', 'target', 'targetVersion', 'scopeVersion', 'unresolved']);
  const lists = {
    tasks: ['id', 'status', 'dependencies', 'approvalRef', 'approvalVersion', 'documentVersion', 'invalidated'],
    intents: ['requestId', 'taskId', 'operation', 'status'],
    checks: ['id', 'taskId', 'status', 'verdict', 'stale'],
    findings: ['id', 'taskId', 'checkId', 'status'],
    acceptances: ['id', 'taskId', 'stale'],
    commits: ['taskId', 'commit'],
  };
  Object.assign(state, pickLists(source, lists));

  const summary: Record<string, unknown> = {...pick(result, [
    'workflowId', 'decision', 'revision', 'ruleIds', 'reason', 'coverage', 'support', 'nextActions', 'requiredEvidence',
  ]), state};
  if (Object.hasOwn(result, 'changeFingerprints') && isRecord(result.changeFingerprints)) {
    summary.changeFingerprints = pick(result.changeFingerprints, ['tasks', 'final']);
  }
  const omitted = new Set([
    ...Object.keys(result).filter(key => !Object.hasOwn(summary, key)),
    ...Object.keys(source).filter(key => !Object.hasOwn(state, key)),
  ]);
  return {...summary, view: 'summary', omitted: [...omitted].sort()};
}

export function compactStatus(result: unknown): unknown {
  if (!isRecord(result) || !Object.hasOwn(result, 'state') || !isRecord(result.state)) return result;

  const source = result.state;
  const state = pick(source, ['target', 'targetVersion', 'scopeVersion', 'unresolved']);
  if (isRecord(state.target)) state.target = pick(state.target, ['head', 'branch']);
  if (Array.isArray(state.unresolved)) {
    state.unresolved = state.unresolved.filter(entry => isRecord(entry) && !entry.resolvedBy);
  }
  Object.assign(state, pickLists(source, {
    tasks: ['id', 'status'],
    intents: ['requestId', 'taskId', 'operation', 'status'],
    findings: ['id', 'taskId', 'checkId', 'status'],
  }));

  const compact: Record<string, unknown> = {...pick(result, [
    'workflowId', 'decision', 'revision', 'ruleIds', 'reason', 'nextActions', 'requiredEvidence',
  ]), state};
  if (Object.hasOwn(result, 'changeFingerprints') && isRecord(result.changeFingerprints)) {
    compact.changeFingerprints = pick(result.changeFingerprints, ['tasks', 'final']);
  }
  return {...compact, view: 'compact'};
}

function viewStatus(result: unknown, view: StatusView = 'summary'): unknown {
  if (view === 'full') return result;
  if (view === 'compact') return compactStatus(result);
  return summarizeStatus(result);
}

export function summarizeDecision(result: Record<string, unknown>): Record<string, unknown> {
  if (result.decision === 'allow' && result.proposedTransition != null) {
    const {proposedTransition: _omitted, ...rest} = result;
    return {...rest, view: 'summary', omitted: ['proposedTransition']};
  }
  return {...result, view: 'summary', omitted: []};
}

function parseStatusBatch({items, cwd}: ToolParams) {
  const invalid = (field: string, expected: string) => ({
    invalidFields: [{field, problem: 'invalid_value', expected}],
  });
  if (!Array.isArray(items) || items.length < 1 || items.length > 20) return invalid('items', '1-20 items');
  const seen = new Set<string>();
  const batch: {workflow: string; cwd: string}[] = [];
  for (const [index, item] of items.entries()) {
    const field = `items[${index}]`;
    if (!isRecord(item)) return invalid(field, 'object');
    if (typeof item.workflow !== 'string') return invalid(field + '.workflow', 'string');
    if (Object.hasOwn(item, 'cwd') && typeof item.cwd !== 'string') return invalid(field + '.cwd', 'string');
    if (Object.keys(item).some(key => key !== 'workflow' && key !== 'cwd')) return invalid(field, 'workflow and optional cwd');
    const resolvedCwd = typeof item.cwd === 'string' ? item.cwd : cwd;
    const pair = JSON.stringify([item.workflow, resolvedCwd]);
    if (seen.has(pair)) return invalid(field, 'unique workflow and cwd');
    seen.add(pair);
    batch.push({workflow: item.workflow, cwd: resolvedCwd});
  }
  return {batch};
}

interface BatchStep {
  tool: string;
  input: Record<string, unknown>;
  slug?: string;
  view?: StatusView;
}

const REVISION_REFERENCE = '$revision';
const REVISION_STEPS = ['arc_record', 'arc_prepare', 'arc_result', 'arc_reconcile'];
const RECORD_STEPS = ['arc_init', ...REVISION_STEPS];
const DISPATCH_STEPS = ['arc_run_dispatch', 'arc_resume', 'arc_observe'];
const EXTERNAL_OPERATIONS = ['push', 'merge', 'deploy', 'publish'];
/** Only a whole value is a reference. The same characters inside a longer text stay text. */
const isReference = (value: string) => value === REVISION_REFERENCE || /^\$dispatchId(?::\S*)?$/.test(value);
const preparedStep = (value: string) => {
  const match = /^\$dispatchId:(0|[1-9]\d*)$/.exec(value);
  return match ? Number(match[1]) : null;
};

/** Copies a JSON value and lets `change` replace each string. `place` is written as in `members[0].dispatchId`. */
function mapStrings(value: unknown, change: (place: string, text: string) => unknown, place = ''): unknown {
  if (typeof value === 'string') return change(place, value);
  if (Array.isArray(value)) return value.map((item, index) => mapStrings(item, change, `${place}[${index}]`));
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) =>
    [key, mapStrings(item, change, place ? `${place}.${key}` : key)]));
}

/** What a reference at this place must be, or null when none may stand there. */
function referenceAt(tool: string, place: string): 'revision' | 'dispatch' | null {
  if (place === 'expectedRevision') return REVISION_STEPS.includes(tool) ? 'revision' : null;
  if (place === 'dispatchId') return DISPATCH_STEPS.includes(tool) ? 'dispatch' : null;
  if (tool === 'arc_pair_open') return /^members\[\d+\]\.dispatchId$/.test(place) ? 'dispatch' : null;
  return tool === 'arc_result' && place === 'result.data.agentId' ? 'dispatch' : null;
}

function misplacedReference({tool, input}: BatchStep, earlier: readonly BatchStep[]) {
  let problem: {place: string; expected: string} | null = null;
  mapStrings(input, (place, value) => {
    if (problem || !isReference(value)) return value;
    const kind = referenceAt(tool, place), prepared = preparedStep(value);
    if (kind === 'revision') {
      if (value !== REVISION_REFERENCE || !earlier.some(step => RECORD_STEPS.includes(step.tool))) {
        problem = {place, expected: '$revision after an earlier record step'};
      }
    } else if (kind === 'dispatch') {
      if (prepared === null || earlier[prepared]?.tool !== 'arc_prepare_dispatch') {
        problem = {place, expected: '$dispatchId:<n> of an earlier arc_prepare_dispatch step'};
      }
    } else problem = {place, expected: 'a value without $revision or $dispatchId'};
    return value;
  });
  return problem as {place: string; expected: string} | null;
}

const operationOf = (step: BatchStep | undefined) => step?.tool === 'arc_prepare' ? step.input.operation : undefined;

function parseBatch(steps: unknown) {
  const invalid = (field: string, expected: string) => ({invalidFields: [{field, problem: 'invalid_value', expected}]});
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > BATCH_MAX_STEPS) return invalid('steps', '1-10 steps');
  const batch: BatchStep[] = [];
  const requestIds = new Set<string>();
  for (const [index, item] of steps.entries()) {
    const field = `steps[${index}]`;
    if (!isRecord(item)) return invalid(field, 'object');
    if (Object.keys(item).some(key => !['tool', 'input', 'slug', 'view'].includes(key))) {
      return invalid(field, 'tool, input and optional slug and view');
    }
    const {tool: name, input, slug, view} = item;
    const tool = typeof name === 'string' && BATCH_TOOLS.includes(name) ? toolsByName.get(name) : undefined;
    if (!tool) return invalid(field + '.tool', 'one of ' + BATCH_TOOLS.join(', '));
    if (!isRecord(input)) return invalid(field + '.input', 'object');
    if (tool.slug ? typeof slug !== 'string' : Object.hasOwn(item, 'slug')) {
      return invalid(field + '.slug', tool.slug ? 'string' : 'only for arc_handoff_record_write');
    }
    if (Object.hasOwn(item, 'view') && !(tool.view && tool.view.includes(view as StatusView))) {
      return invalid(field + '.view', 'summary or full, only for ' + REVISION_STEPS.join(', '));
    }
    const step: BatchStep = {
      tool: tool.name, input,
      ...(typeof slug === 'string' ? {slug} : {}), ...(view === undefined ? {} : {view: view as StatusView}),
    };
    const misplaced = misplacedReference(step, batch);
    if (misplaced) return invalid(`${field}.input.${misplaced.place}`, misplaced.expected);
    if (typeof input.requestId === 'string') {
      if (requestIds.has(input.requestId)) return invalid(field + '.input.requestId', 'unique request ID');
      requestIds.add(input.requestId);
    }
    if (step.tool === 'arc_observe') {
      if (input.event !== 'started' && input.event !== 'completed') return invalid(field + '.input.event', 'started or completed');
      if (Object.hasOwn(input, 'waitMs')) return invalid(field + '.input.waitMs', 'no waitMs');
    }
    if (step.tool === 'arc_pair_open' && batch.some(({tool}) => tool === 'arc_pair_open')) {
      return invalid(field + '.tool', 'one arc_pair_open');
    }
    const operation = operationOf(step), operationField = field + '.input.operation';
    const afterAccept = operationOf(batch[0]) === 'accept';
    if (typeof operation === 'string' && EXTERNAL_OPERATIONS.includes(operation)) {
      return invalid(operationField, 'no push, merge, deploy or publish');
    }
    if (operation === 'accept' && index > 0) return invalid(operationField, 'accept only as the first step');
    if (afterAccept && operation !== 'commit') return invalid(field, 'only a commit prepare after accept');
    if (operation === 'commit' && (index !== steps.length - 1 || index > 0 && !(index === 1 && afterAccept))) {
      return invalid(operationField, 'commit as the last step, alone or right after accept');
    }
    batch.push(step);
  }
  return {steps: batch};
}

const filled = (value: unknown) => Array.isArray(value) ? value.length > 0 : isRecord(value) && Object.keys(value).length > 0;

/** Whether the preparation returned something that belongs into the brief of this role. */
function needsBriefInput(result: Record<string, unknown>) {
  const {toolAccess, toolAccessDefault: preset, toolAccessSuggestion, uiSkills} = result;
  return isRecord(toolAccess) && filled(toolAccess.conditions) || filled(toolAccessSuggestion) ||
    isRecord(uiSkills) && (uiSkills.delivery !== 'none' && filled(uiSkills) || filled(uiSkills.warnings)) ||
    isRecord(preset) && preset.applied === false && preset.reason !== 'explicit_request';
}

const startsPrepared = ({tool, input}: BatchStep, index: number) => {
  const reference = `$dispatchId:${index}`;
  if (tool === 'arc_run_dispatch') return input.dispatchId === reference;
  return tool === 'arc_pair_open' && Array.isArray(input.members) &&
    input.members.some(member => isRecord(member) && member.dispatchId === reference);
};

export function createToolHandler({
  readConfig, userHome, loadRuntime,
  readCore = readRuntimeCoreState, onCall = null,
  observeWaitLimitMs = OBSERVE_WAIT_LIMIT_MS, now = Date.now,
}: ToolHandlerOptions) {
  const runtimeLoader: RuntimeLoader = loadRuntime ?? createRuntimeLoader({userHome});
  const guard = createCoreGuard({userHome, readCore, runtimeLoader});
  let statusPool: ReturnType<typeof createStatusPool> | undefined;
  let closing: Promise<void> | undefined;
  let retiring: Promise<void> = Promise.resolve();

  function configuredPlatform(platform: Platform) {
    const config = readConfig();
    if (config.enabled === false) return serverFailure('server_disabled', 'The ARC MCP server is disabled.');
    if (!config.homes?.[platform]) return serverFailure('platform_not_configured', 'The requested platform has no configured ARC home.');
    return {config};
  }

  function loadStatusRuntime(packageVersion: unknown) {
    if (loadRuntime) return guard.load(packageVersion);
    const core = guard.check(packageVersion);
    if ('content' in core) return core;
    if (closing) return serverFailure('runtime_unavailable', 'The ARC MCP server is closing.');
    if (statusPool?.runtimeHash !== core.manifest.runtimeHash) {
      if (statusPool) {
        const stopped = statusPool.close();
        retiring = Promise.all([retiring, stopped]).then(() => {});
      }
      statusPool = createStatusPool(userHome, core.manifest.runtimeHash);
    }
    return {runtime: statusPool};
  }

  async function executeStatusBatch(params: ToolParams, config: ReturnType<ToolHandlerOptions['readConfig']>) {
    const parsed = parseStatusBatch(params);
    if ('invalidFields' in parsed) {
      return cliResult(2, {
        workflowId: null, decision: 'deny', reasonCode: 'invalid_request',
        message: 'Invalid status batch items.', invalidFields: parsed.invalidFields,
      });
    }
    const loaded = await loadStatusRuntime(config.packageVersion);
    if ('content' in loaded) return loaded;
    const view = params.view ?? 'summary';
    const items = await Promise.all(parsed.batch.map(async ({workflow, cwd}) => {
      const response = await runRuntime(loaded.runtime, {command: 'status', cwd, workflowId: workflow}, {...config.env});
      if ('serverError' in response) return {workflow, cwd, serverError: response.serverError};
      const {exitCode, result} = response;
      return {workflow, cwd, exitCode, result: viewStatus(result, view)};
    }));
    return cliResult(0, {view, items});
  }

  async function executeBatch(params: ToolParams): Promise<ReturnType<typeof toolResponse>> {
    const startedAt = now(), limitMs = batchTimeLimitMs(params.platform);
    const parsed = parseBatch(params.steps);
    if ('invalidFields' in parsed) {
      return cliResult(2, {
        workflowId: params.workflow ?? null, decision: 'deny', reasonCode: 'invalid_request',
        message: 'Invalid batch steps.', invalidFields: parsed.invalidFields,
      });
    }
    const {steps} = parsed;
    const done: Record<string, unknown>[] = [];
    const finish = (exitCode: number, stopped: {index: number; reason: string; uncertain: boolean} | null) => cliResult(exitCode, {
      decision: exitCode === 0 ? 'allow' : exitCode === 2 ? 'deny' : 'hold',
      steps: done, stopped, notRun: steps.map((_step, index) => index).slice(done.length),
    });
    let revision: unknown;
    const dispatchIds = new Map<number, unknown>();
    for (const [index, {tool, input, ...options}] of steps.entries()) {
      if (index > 0 && now() - startedAt > limitMs) return finish(3, {index, reason: 'time_limit', uncertain: false});
      const resolved = mapStrings(input, (_place, value) => {
        if (!isReference(value)) return value;
        return value === REVISION_REFERENCE ? revision : dispatchIds.get(preparedStep(value)!);
      }) as Record<string, unknown>;
      const response = await execute(tool, {
        platform: params.platform, cwd: params.cwd, workflow: params.workflow, input: resolved, ...options,
      });
      const payload = JSON.parse(response.content[0].text) as Record<string, unknown>;
      done.push({index, tool, ...payload});
      if (response.isError) return finish(1, {index, reason: 'server_error', uncertain: true});
      const exitCode = payload.exitCode as number, result = payload.result as Record<string, unknown>;
      if (exitCode !== 0 || result.decision !== 'allow') {
        return finish(exitCode || 3, {index, reason: 'step_not_allowed', uncertain: exitCode === 1});
      }
      if (RECORD_STEPS.includes(tool)) revision = result.revision;
      if (tool === 'arc_prepare_dispatch') {
        dispatchIds.set(index, result.dispatchId);
        if (needsBriefInput(result) && steps.slice(index + 1).some(step => startsPrepared(step, index))) {
          return finish(3, {index: index + 1, reason: 'brief_input_required', uncertain: false});
        }
      }
    }
    return finish(0, null);
  }

  async function execute(toolName: string, params: ToolParams): Promise<ReturnType<typeof toolResponse>> {
    const configured = configuredPlatform(params.platform);
    if ('content' in configured) return configured;
    const {config} = configured;
    if (toolName === STATUS_BATCH_TOOL.name) return executeStatusBatch(params, config);
    if (toolName === BATCH_TOOL.name) return executeBatch(params);
    const tool = toolsByName.get(toolName);
    if (!tool) throw new RangeError(`Unknown ARC MCP tool: ${toolName}`);

    const waitMs = params.input?.waitMs;
    const limitMs = observeWaitLimitMs[params.platform];
    if ((toolName === 'arc_observe' || toolName === 'arc_pair_status') && Number.isInteger(waitMs) && (waitMs as number) > limitMs) {
      return deny(params, 'mcp_long_wait_unsupported', `Use the CLI path for ${tool.command} with waitMs > ${limitMs}.`, {limitMs});
    }
    const loaded = await guard.load(config.packageVersion);
    if ('content' in loaded) return loaded;
    const response = await runRuntime(loaded.runtime, {
      command: tool.command,
      cwd: params.cwd,
      workflowId: tool.workflow ? params.workflow : undefined,
      slug: tool.slug ? params.slug : undefined,
      input: tool.input ? params.input : undefined,
    }, {...config.env});
    if ('serverError' in response) return serverFailure(response.serverError.code, response.serverError.message);
    const {exitCode, result} = response;
    if (toolName === 'arc_status') return cliResult(exitCode, viewStatus(result, params.view));
    if (!tool.view || params.view === 'full') return cliResult(exitCode, result);
    return cliResult(exitCode, summarizeDecision(result));
  }

  const handle = async (toolName: string, params: ToolParams) => {
    const response = await execute(toolName, params);
    onCall?.({tool: toolName, platform: params.platform, ...response.meta});
    return response;
  };
  return Object.assign(handle, {
    close() {
      closing ??= Promise.all([retiring, statusPool?.close()]).then(() => {});
      return closing;
    },
    loadedRuntimeHash: () => runtimeLoader.loadedRuntimeHash?.() ?? null,
  });
}
