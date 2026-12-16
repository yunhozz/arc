import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLATFORMS, runtimeCorePaths } from './config.mjs';
function defineTool(command, { workflow = 'required', slug = null, input = 'required', description } = {}) {
    return Object.freeze({
        name: 'arc_' + command.replaceAll(/[- ]/g, '_'),
        args: Object.freeze(command.split(' ')),
        workflow,
        slug,
        input,
        ...(description === undefined ? {} : { description }),
    });
}
// Measured 2026-12-16: claude 2.1.348 ok<=55s first-fail=90s; codex 0.178.0 ok<=180s first-fail=300s; gemini 0.74.0 unmeasured (client rejected before any tool call: no longer supported for Gemini Code Assist for individuals) (0); grok unsupported (0).
export const OBSERVE_WAIT_LIMIT_MS = Object.freeze({ claude: 49000, codex: 162000, gemini: 0, grok: 0 });
export const TOOLS = Object.freeze([
    defineTool('init'),
    defineTool('record'),
    defineTool('status', {
        input: null,
        description: 'Get workflow status. Use view "summary" (default) for key workflow details or "full" for the complete CLI result.',
    }),
    defineTool('reconcile'),
    defineTool('prepare'),
    defineTool('result'),
    defineTool('routing-status', { workflow: 'optional' }),
    defineTool('prepare-dispatch'),
    defineTool('run-dispatch'),
    defineTool('observe'),
    defineTool('resume'),
    defineTool('cancel'),
    defineTool('cleanup-dispatches', { workflow: 'optional', input: 'optional' }),
    defineTool('start-host-service'),
    defineTool('handoff-record write', { workflow: null, slug: 'required' }),
    defineTool('handoff-record save-revision', { workflow: null, slug: 'required' }),
]);
export const CLI_ONLY_COMMANDS = [];
const toolsByName = new Map(TOOLS.map(tool => [tool.name, tool]));
export function toolInputSchema(tool) {
    const required = ['platform', 'cwd'];
    const properties = {
        platform: { enum: [...PLATFORMS] }, cwd: { type: 'string', minLength: 1 },
    };
    for (const key of ['workflow', 'slug', 'input']) {
        if (tool[key] === null)
            continue;
        properties[key] = { type: key === 'input' ? 'object' : 'string' };
        if (tool[key] === 'required')
            required.push(key);
    }
    if (tool.name === 'arc_status')
        properties.view = { enum: ['summary', 'full'] };
    return { type: 'object', additionalProperties: false, required, properties };
}
export function buildCommandArgs(tool, params) {
    const args = [...tool.args, '--cwd', params.cwd];
    if (tool.workflow && params.workflow !== undefined)
        args.push('--workflow', params.workflow);
    if (tool.slug)
        args.push('--slug', params.slug);
    if (tool.input)
        args.push('--input', '-');
    return args;
}
// Same module order as COOPERATIVE_RUNTIME_MODULES in lib/runtime/bootstrap.mjs. The server copy has no lib/runtime, so
// a test compares this list with the installer's.
export const RUNTIME_CORE_MODULES = Object.freeze([
    'cli.mjs', 'command.mjs', 'bootstrap.mjs', 'cooperative-schema.mjs', 'cooperative.mjs', 'evaluate.mjs',
    'scope.mjs', 'store.mjs', 'git-evidence.mjs', 'assignment.mjs', 'verification.mjs', 'acceptance.mjs', 'external.mjs',
    'schema.mjs', 'operations.mjs', 'gate.mjs', 'adapters/codex.mjs', 'adapters/claude.mjs', 'capabilities.mjs',
    'identity.mjs', 'git-query.mjs', 'target-preparation.mjs',
    'local-cli.mjs', 'role-routing-config.mjs', 'role-routing.mjs', 'role-bridge.mjs',
    'role-dispatch-policy.mjs', 'role-dispatch-store.mjs', 'role-bridge-args.mjs', 'role-observe.mjs',
    'role-supervisor.mjs', 'platform-registry.mjs', 'gemini-stream.mjs', 'grok-stream.mjs', 'grok-sandbox.mjs',
    'tool-access.mjs', 'host-service.mjs', 'native-host-service.mjs',
]);
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;
const digest = (bytes) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
function validRelative(rel) {
    return rel !== '' && rel !== 'core.json' && !rel.includes('\\') && !rel.includes('\0') &&
        rel.split('/').every(part => part && part !== '.' && part !== '..');
}
function validManifest(manifest) {
    if (!isRecord(manifest))
        return false;
    const keys = Object.keys(manifest);
    if (keys.length !== 5 || !['schema', 'packageVersion', 'runtimeHash', 'policyHash', 'files'].every(key => keys.includes(key))) {
        return false;
    }
    if (manifest.schema !== 1 || typeof manifest.packageVersion !== 'string' || !manifest.packageVersion)
        return false;
    if (typeof manifest.runtimeHash !== 'string' || !HASH_PATTERN.test(manifest.runtimeHash) ||
        typeof manifest.policyHash !== 'string' || !HASH_PATTERN.test(manifest.policyHash))
        return false;
    const files = manifest.files;
    return isRecord(files) &&
        Object.entries(files).every(([rel, hash]) => validRelative(rel) && typeof hash === 'string' && HASH_PATTERN.test(hash));
}
function walk(root, prefix = '') {
    const names = [];
    for (const entry of fs.readdirSync(path.join(root, prefix), { withFileTypes: true })) {
        const rel = prefix ? prefix + '/' + entry.name : entry.name;
        if (entry.isDirectory())
            names.push(...walk(root, rel));
        else if (entry.isFile())
            names.push(rel);
        else
            throw new Error('Unsafe runtime core entry');
    }
    return names;
}
// Same judgment as readRuntimeCore in lib/installer/runtime-core.mjs; the server copy cannot import the installer.
export function readRuntimeCoreState(userHome) {
    const { root, manifest: manifestFile } = runtimeCorePaths(userHome);
    const missing = { state: 'missing', manifest: null };
    const invalid = { state: 'invalid', manifest: null };
    let stat;
    try {
        stat = fs.lstatSync(root);
    }
    catch (error) {
        const code = error.code;
        return code === 'ENOENT' || code === 'ENOTDIR' ? missing : invalid;
    }
    if (!stat.isDirectory())
        return invalid;
    try {
        const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
        if (!validManifest(manifest))
            return invalid;
        const present = walk(root).filter(rel => rel !== 'core.json');
        if (present.some(rel => rel.endsWith('.mjs') && !Object.hasOwn(manifest.files, rel)))
            return invalid;
        const contents = new Map();
        for (const [rel, hash] of Object.entries(manifest.files)) {
            const file = path.join(root, rel);
            if (!fs.lstatSync(file).isFile())
                return invalid;
            const data = fs.readFileSync(file);
            if (digest(data) !== hash)
                return invalid;
            contents.set(rel, data);
        }
        const policy = contents.get('role-policy.json');
        if (!policy || digest(policy) !== manifest.policyHash)
            return invalid;
        const modules = [];
        for (const name of RUNTIME_CORE_MODULES) {
            const data = contents.get(name);
            if (!data)
                return invalid;
            modules.push(data);
        }
        if (digest(Buffer.concat(modules)) !== manifest.runtimeHash)
            return invalid;
        return { state: 'ready', manifest };
    }
    catch {
        return invalid;
    }
}
export function createRuntimeLoader({ userHome, importModule = url => import(url) }) {
    let runtime;
    let loadedHash = null;
    const load = () => {
        if (!runtime) {
            const url = pathToFileURL(runtimeCorePaths(userHome).cli);
            loadedHash = readRuntimeCoreState(userHome).manifest?.runtimeHash ?? null;
            runtime = Promise.resolve().then(() => importModule(url)).then((module) => {
                const runtimeModule = module;
                if (typeof runtimeModule.runWorkflowCommand !== 'function')
                    throw new TypeError('Missing runWorkflowCommand export');
                return runtimeModule;
            });
            runtime.catch(() => { runtime = undefined; loadedHash = null; });
        }
        return runtime;
    };
    return Object.assign(load, { loadedRuntimeHash: () => loadedHash });
}
export function toolResponse(payload, { exitCode = null, serverError = null }) {
    return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        isError: serverError !== null,
        meta: { exitCode, serverError },
    };
}
export function serverFailure(code, message) {
    return toolResponse({ serverError: { code, message } }, { serverError: code });
}
export function cliResult(exitCode, result) {
    return toolResponse({ exitCode, result }, { exitCode });
}
function deny(params, reasonCode, message, extra = {}) {
    return cliResult(2, { workflowId: params.workflow ?? null, decision: 'deny', reasonCode, message, ...extra });
}
export function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function readRuntimeResult(output) {
    const line = output.replace(/\r?\n$/, '');
    if (/[\r\n]/.test(line))
        return null;
    try {
        const result = JSON.parse(line);
        return isRecord(result) ? result : null;
    }
    catch {
        return null;
    }
}
function pick(source, keys) {
    return Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]));
}
export function summarizeStatus(result) {
    if (!isRecord(result) || !Object.hasOwn(result, 'state') || !isRecord(result.state))
        return result;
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
    for (const [key, fields] of Object.entries(lists)) {
        const list = source[key];
        if (!Object.hasOwn(source, key) || !Array.isArray(list))
            continue;
        let entries = list.filter(isRecord);
        if (key === 'intents') {
            entries = entries.filter(({ status }) => status === 'prepared' || status === 'unknown' || status === 'mismatch');
        }
        if (key === 'findings')
            entries = entries.filter(entry => entry.status !== 'closed');
        state[key] = entries.map(entry => pick(entry, fields));
    }
    const summary = { ...pick(result, [
            'workflowId', 'decision', 'revision', 'ruleIds', 'reason', 'coverage', 'support', 'nextActions', 'requiredEvidence',
        ]), state };
    if (Object.hasOwn(result, 'changeFingerprints') && isRecord(result.changeFingerprints)) {
        summary.changeFingerprints = pick(result.changeFingerprints, ['tasks', 'final']);
    }
    const omitted = new Set([
        ...Object.keys(result).filter(key => !Object.hasOwn(summary, key)),
        ...Object.keys(source).filter(key => !Object.hasOwn(state, key)),
    ]);
    return { ...summary, view: 'summary', omitted: [...omitted].sort() };
}
export function createToolHandler({ readConfig, loadRuntime, readCore = readRuntimeCoreState, userHome, onCall = null, cliOnly = CLI_ONLY_COMMANDS, observeWaitLimitMs = OBSERVE_WAIT_LIMIT_MS, }) {
    async function execute(toolName, params) {
        const config = readConfig();
        if (config.enabled === false)
            return serverFailure('server_disabled', 'The ARC MCP server is disabled.');
        const home = config.homes?.[params.platform];
        if (!home)
            return serverFailure('platform_not_configured', 'The requested platform has no configured ARC home.');
        const tool = toolsByName.get(toolName);
        if (!tool)
            throw new RangeError(`Unknown ARC MCP tool: ${toolName}`);
        const waitMs = params.input?.waitMs;
        const limitMs = observeWaitLimitMs[params.platform];
        if (toolName === 'arc_observe' && Number.isInteger(waitMs) && waitMs > limitMs) {
            return deny(params, 'mcp_long_wait_unsupported', `Use the CLI path for observe with waitMs > ${limitMs}.`, { limitMs });
        }
        if (cliOnly.includes(tool.args.join(' '))) {
            return deny(params, 'mcp_cli_only_command', 'Use the CLI path for this command.');
        }
        const core = readCore(userHome);
        if (core.state !== 'ready')
            return serverFailure('runtime_unavailable', 'The ARC runtime core is not available.');
        const mismatch = () => serverFailure('runtime_version_mismatch', 'The ARC runtime core changed after this server started. Restart the ARC MCP server.');
        if (core.manifest.packageVersion !== config.packageVersion)
            return mismatch();
        const loadedHash = loadRuntime.loadedRuntimeHash?.() ?? null;
        if (loadedHash !== null && loadedHash !== core.manifest.runtimeHash)
            return mismatch();
        let runtime;
        try {
            runtime = await loadRuntime();
        }
        catch {
            return serverFailure('runtime_unavailable', 'Unable to load the configured ARC runtime.');
        }
        let output = '';
        const io = { output: { write: chunk => { output += chunk; } }, env: { ...config.env } };
        let exitCode;
        try {
            if (tool.input)
                io.input = params.input === undefined ? '' : JSON.stringify(params.input);
            exitCode = await runtime.runWorkflowCommand(buildCommandArgs(tool, params), io);
        }
        catch {
            return serverFailure('runtime_threw', 'The ARC runtime threw an exception.');
        }
        const result = readRuntimeResult(output);
        return result ? cliResult(exitCode, toolName === 'arc_status' && params.view !== 'full' ? summarizeStatus(result) : result)
            : serverFailure('runtime_output_invalid', 'Expected one JSON object line from the ARC runtime.');
    }
    return async (toolName, params) => {
        const response = await execute(toolName, params);
        onCall?.({ tool: toolName, platform: params.platform, ...response.meta });
        return response;
    };
}
