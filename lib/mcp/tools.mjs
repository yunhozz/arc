import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLATFORMS } from './config.mjs';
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
export function createRuntimeLoader({ importModule = url => import(url) } = {}) {
    const cache = new Map();
    return async (home) => {
        if (!cache.has(home)) {
            const url = pathToFileURL(path.join(home, 'skills', 'arc', 'runtime', 'cli.mjs'));
            const runtime = Promise.resolve().then(() => importModule(url)).then((module) => {
                const runtimeModule = module;
                if (typeof runtimeModule.runWorkflowCommand !== 'function')
                    throw new TypeError('Missing runWorkflowCommand export');
                return runtimeModule;
            });
            cache.set(home, runtime);
        }
        return cache.get(home);
    };
}
function toolResponse(payload, { exitCode = null, serverError = null }) {
    return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        isError: serverError !== null,
        meta: { exitCode, serverError },
    };
}
function serverFailure(code, message) {
    return toolResponse({ serverError: { code, message } }, { serverError: code });
}
function cliResult(exitCode, result) {
    return toolResponse({ exitCode, result }, { exitCode });
}
function deny(params, reasonCode, message, extra = {}) {
    return cliResult(2, { workflowId: params.workflow ?? null, decision: 'deny', reasonCode, message, ...extra });
}
function isRecord(value) {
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
export function createToolHandler({ config, loadRuntime, onCall = null, cliOnly = CLI_ONLY_COMMANDS, observeWaitLimitMs = OBSERVE_WAIT_LIMIT_MS }) {
    async function execute(toolName, params) {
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
        let runtime;
        try {
            runtime = await loadRuntime(home);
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
