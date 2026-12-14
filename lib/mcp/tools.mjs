import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLATFORMS } from './config.mjs';
function defineTool(command, { workflow = 'required', slug = null, input = 'required' } = {}) {
    return Object.freeze({
        name: 'arc_' + command.replaceAll(/[- ]/g, '_'),
        args: Object.freeze(command.split(' ')),
        workflow,
        slug,
        input,
    });
}
export const TOOLS = Object.freeze([
    defineTool('init'),
    defineTool('record'),
    defineTool('status', { input: null }),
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
function deny(params, reasonCode, message) {
    return cliResult(2, { workflowId: params.workflow ?? null, decision: 'deny', reasonCode, message });
}
function readRuntimeResult(output) {
    const line = output.replace(/\r?\n$/, '');
    if (/[\r\n]/.test(line))
        return null;
    try {
        const result = JSON.parse(line);
        return result && typeof result === 'object' && !Array.isArray(result) ? result : null;
    }
    catch {
        return null;
    }
}
export function createToolHandler({ config, loadRuntime, onCall = null, cliOnly = CLI_ONLY_COMMANDS }) {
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
        if (toolName === 'arc_observe' && Number.isInteger(waitMs) && waitMs > 0) {
            return deny(params, 'mcp_long_wait_unsupported', 'Use the CLI path for observe with waitMs > 0.');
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
        return result ? cliResult(exitCode, result)
            : serverFailure('runtime_output_invalid', 'Expected one JSON object line from the ARC runtime.');
    }
    return async (toolName, params) => {
        const response = await execute(toolName, params);
        onCall?.({ tool: toolName, platform: params.platform, ...response.meta });
        return response;
    };
}
