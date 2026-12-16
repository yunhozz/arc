import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { initializeCooperativeWorkflow, commandResult } from './bootstrap.mjs';
import { runCooperativeCommand } from './cooperative.mjs';
import { absolute, validateWorkflowId } from './scope.mjs';
import { saveRevisionCopy, writeHandoffRecord } from './handoff-record.mjs';
import { prepareRoleDispatch as prepareRoleDispatchJs, routingStatus as routingStatusJs, invalidRoutingRequest, cleanupDispatches as cleanupDispatchesJs, assignmentProblems } from './role-routing.mjs';
import { shapeStartHostServiceResult, startNativeHostServices as startNativeHostServicesJs } from './native-host-service.mjs';
import { runBridgeDispatch as runBridgeDispatchJs, recordRoleObservation as recordRoleObservationJs, resumeRoleDispatch as resumeRoleDispatchJs, cancelRoleDispatch as cancelRoleDispatchJs, heldRoutingResult, observationProblems as observationProblemsJs } from './role-bridge.mjs';
// The JavaScript modules infer narrow parameter types from their defaults; callers pass the documented request objects.
const prepareRoleDispatch = prepareRoleDispatchJs;
const routingStatus = routingStatusJs;
const cleanupDispatches = cleanupDispatchesJs;
const startNativeHostServices = startNativeHostServicesJs;
const runBridgeDispatch = runBridgeDispatchJs;
const recordRoleObservation = recordRoleObservationJs;
const resumeRoleDispatch = resumeRoleDispatchJs;
const cancelRoleDispatch = cancelRoleDispatchJs;
const observationProblems = observationProblemsJs;
const HANDOFF_RECORD_COMMANDS = ['write', 'save-revision'];
const COOPERATIVE_COMMANDS = ['init', 'record', 'status', 'reconcile', 'prepare', 'result'];
const ROUTING_COMMANDS = ['routing-status', 'prepare-dispatch', 'run-dispatch', 'observe', 'resume', 'cancel', 'cleanup-dispatches', 'start-host-service'];
async function runHandoffRecordCommand([command, ...args], io, output) {
    const options = {};
    const saveRevision = command === 'save-revision';
    try {
        if (!saveRevision && command !== 'write')
            throw Error('Expected handoff-record write');
        for (let i = 0; i < args.length; i += 2) {
            const key = args[i];
            if (!['--cwd', '--slug', '--input'].includes(key) || options[key] !== undefined || typeof args[i + 1] !== 'string')
                throw Error('Invalid handoff-record option');
            options[key] = args[i + 1];
        }
        const cwd = options['--cwd'], slug = options['--slug'];
        if (!absolute(cwd))
            throw Error('Absolute workspace required');
        if (slug === undefined || options['--input'] !== '-')
            throw Error(`Handoff record ${command} requires --slug and --input -`);
        const rawInput = io.input ?? fs.readFileSync(0, 'utf8');
        let input;
        try {
            input = JSON.parse(rawInput);
        }
        catch {
            throw Error('Expected JSON handoff input');
        }
        let result;
        if (saveRevision) {
            const keys = ['sourcePath', 'contentHash', 'name'];
            if (!input || typeof input !== 'object' || Object.keys(input).length !== keys.length ||
                !keys.every(key => Object.hasOwn(input, key) && typeof input[key] === 'string'))
                throw Error('Expected sourcePath, contentHash and name strings');
            const { sourcePath, contentHash, name } = input;
            result = await saveRevisionCopy({ cwd, slug, sourcePath, contentHash, name });
        }
        else {
            if (typeof input?.content !== 'string' || !input.content.length)
                throw Error('Expected nonempty handoff content');
            result = await writeHandoffRecord({ cwd, slug, content: input.content });
        }
        output.write(JSON.stringify(result) + '\n');
        return result.decision === 'deny' ? 2 : result.decision === 'hold' ? 3 : 0;
    }
    catch (error) {
        const failure = { decision: 'hold', reasonCode: 'handoff_write_failed', message: error.message };
        if (!saveRevision)
            failure.fallback = 'inline';
        output.write(JSON.stringify(failure) + '\n');
        return 1;
    }
}
function routingOptions(command, args) {
    const options = {}, problems = [];
    const add = (field, problem, expected) => problems.push({ field, problem, expected });
    for (let i = 0; i < args.length; i += 2) {
        const key = args[i], value = args[i + 1];
        if (!['--cwd', '--workflow', '--input'].includes(key)) {
            const field = typeof key === 'string' && /^--[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key) ? key.slice(2) : '<unrecognized option>';
            add(field, 'not_allowed', 'option not accepted by this command');
        }
        else if (Object.hasOwn(options, key)) {
            add(key.slice(2), 'invalid_value', 'specified once');
        }
        else {
            options[key] = typeof value === 'string' ? value : undefined;
            if (options[key] === undefined)
                add(key.slice(2), 'missing', 'option value');
        }
    }
    const cwd = options['--cwd'], workflow = options['--workflow'], input = options['--input'];
    if (cwd === undefined)
        add('cwd', 'missing', 'absolute normalized path');
    else if (!absolute(cwd))
        add('cwd', 'invalid_value', 'absolute normalized path');
    let workflowId = null;
    if (workflow !== undefined) {
        try {
            workflowId = validateWorkflowId(workflow);
        }
        catch {
            add('workflow', 'invalid_value', 'workflow ID');
        }
    }
    else if (command !== 'routing-status' && command !== 'cleanup-dispatches') {
        add('workflow', 'missing', 'workflow ID');
    }
    if (input === undefined)
        add('input', 'missing', '-');
    else if (input !== '-')
        add('input', 'invalid_value', '-');
    return { cwd, workflowId, problems };
}
function denyRoutingInput(output, workflowId, problems, shape) {
    output.write(JSON.stringify(shape({ workflowId, ...invalidRoutingRequest({}, problems) })) + '\n');
    return 2;
}
export async function runWorkflowCommand(args, io = {}) {
    const nativeStart = args[0] === 'start-host-service';
    const shape = nativeStart ? shapeStartHostServiceResult : (result) => result;
    const output = io.output ?? process.stdout;
    let workflowId = null, routingWorkflowId = null, isRouting = false;
    if (args[0] === 'handoff-record')
        return runHandoffRecordCommand(args.slice(1), io, output);
    try {
        const [command, ...rest] = args, options = {};
        isRouting = ROUTING_COMMANDS.includes(command);
        if (!COOPERATIVE_COMMANDS.includes(command) && !isRouting)
            throw Error('Expected workflow command');
        // A bridge child must not drive routing itself: the supervisor sets ARC_BRIDGE_CHILD for the child CLI process tree.
        if (isRouting && (io.env ?? process.env).ARC_BRIDGE_CHILD) {
            output.write(JSON.stringify(shape({ workflowId: null, ...invalidRoutingRequest({}), message: 'Routing commands are not available inside a bridge child.' })) + '\n');
            return 2;
        }
        let cwd;
        if (isRouting) {
            const parsed = routingOptions(command, rest);
            cwd = parsed.cwd;
            routingWorkflowId = parsed.workflowId;
            if (parsed.problems.length)
                return denyRoutingInput(output, routingWorkflowId, parsed.problems, shape);
        }
        else {
            for (let i = 0; i < rest.length; i += 2) {
                const key = rest[i];
                if (!['--cwd', '--workflow', '--input'].includes(key) || options[key] !== undefined || typeof rest[i + 1] !== 'string')
                    throw Error('Invalid workflow option');
                options[key] = rest[i + 1];
            }
            cwd = options['--cwd'];
            workflowId = options['--workflow'];
            validateWorkflowId(workflowId);
            if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || path.normalize(cwd) !== cwd)
                throw Error('Absolute workspace required');
            if (command === 'status' ? options['--input'] !== undefined : options['--input'] !== '-')
                throw Error('Mutations require --input -; status takes no input');
        }
        // Check/review, commit and external intents are recorded for the operator.
        // Actual Git mutations remain Orchestrator actions; reconciliation observes their results.
        let input;
        if (command !== 'status') {
            const rawInput = io.input ?? fs.readFileSync(0, 'utf8');
            try {
                input = JSON.parse(rawInput);
            }
            catch (error) {
                if (!isRouting || (command === 'cleanup-dispatches' && !(error instanceof SyntaxError)))
                    throw error;
            }
        }
        let result;
        if (isRouting) {
            const objectInput = input && typeof input === 'object' && !Array.isArray(input);
            if (!objectInput && command !== 'cleanup-dispatches')
                return denyRoutingInput(output, routingWorkflowId, [{ field: 'input', problem: 'invalid_value', expected: 'one JSON object on stdin' }], shape);
            const context = { cwd, userHome: os.homedir(), env: io.env ?? process.env, workflowId: routingWorkflowId, hostPlatform: input?.hostPlatform, executionEnvironment: input?.executionEnvironment };
            const keys = Object.keys(input ?? {}), allowed = { 'routing-status': [['hostPlatform', 'executionEnvironment'], []], 'prepare-dispatch': [['hostPlatform', 'executionEnvironment', 'role', 'expectedRevision', 'requestId', 'taskId'], ['allowedPaths', 'toolAccess', 'planRef', 'mode', 'finalScope']], 'run-dispatch': [['hostPlatform', 'executionEnvironment', 'dispatchId', 'brief'], []], observe: [['hostPlatform', 'executionEnvironment', 'dispatchId'], ['waitMs', 'event', 'nativeAgentId']], resume: [['hostPlatform', 'executionEnvironment', 'dispatchId', 'brief'], []], cancel: [['hostPlatform', 'executionEnvironment', 'dispatchId'], []], 'start-host-service': [['hostPlatform', 'executionEnvironment', 'dispatchId'], []], 'cleanup-dispatches': [['hostPlatform', 'executionEnvironment', 'approvalRef', 'dispatches'], []] }[command];
            const missing = objectInput ? allowed[0].filter(key => !Object.hasOwn(input, key)) : [];
            const unknown = keys.filter((key) => !allowed[0].includes(key) && !allowed[1].includes(key));
            const validKeys = objectInput && !missing.length && !unknown.length;
            const assignment = command === 'prepare-dispatch' ? {
                role: input.role, requestId: input.requestId, taskId: input.taskId,
                ...(Object.hasOwn(input, 'allowedPaths') ? { allowedPaths: input.allowedPaths } : {}),
                ...(Object.hasOwn(input, 'toolAccess') ? { toolAccess: input.toolAccess } : {}),
                ...(Object.hasOwn(input, 'planRef') ? { planRef: input.planRef } : {}),
                ...(Object.hasOwn(input, 'mode') ? { mode: input.mode } : {}),
                ...(Object.hasOwn(input, 'finalScope') ? { finalScope: input.finalScope } : {}),
            } : null;
            const observation = command === 'observe' ? { context, dispatchId: input.dispatchId, waitMs: input.waitMs, event: input.event, nativeAgentId: input.nativeAgentId } : null;
            if (command === 'cleanup-dispatches')
                result = await cleanupDispatches({ context, input: validKeys ? input : undefined });
            else if (!validKeys) {
                const invalidFields = missing.map(field => ({ field, problem: 'missing', expected: 'required key' }));
                for (const key of unknown) {
                    const field = /^[A-Za-z][A-Za-z0-9_.]{0,63}$/.test(key) ? key : '<unrecognized key>';
                    invalidFields.push({ field, problem: 'not_allowed', expected: 'key not accepted by this command' });
                }
                if (assignment)
                    invalidFields.push(...assignmentProblems({ context, assignment, expectedRevision: input.expectedRevision }));
                if (observation)
                    invalidFields.push(...observationProblems({ ...observation, denied: true }));
                result = invalidRoutingRequest(context, invalidFields);
            }
            else {
                result = command === 'routing-status' ? await routingStatus({ context })
                    : assignment ? await prepareRoleDispatch({ context, assignment, expectedRevision: input.expectedRevision })
                        : command === 'run-dispatch' ? await runBridgeDispatch({ context, dispatchId: input.dispatchId, brief: input.brief })
                            : observation ? await recordRoleObservation(observation)
                                : command === 'resume' ? await resumeRoleDispatch({ context, dispatchId: input.dispatchId, brief: input.brief })
                                    : nativeStart ? await startNativeHostServices({ context, dispatchId: input.dispatchId })
                                        : await cancelRoleDispatch({ context, dispatchId: input.dispatchId });
            }
            result = { workflowId: routingWorkflowId, ...result };
        }
        else
            result = await (command === 'init' ? initializeCooperativeWorkflow({ cwd, workflowId, input }) : runCooperativeCommand({ cwd, workflowId, command, input }));
        output.write(JSON.stringify(shape(result)) + '\n');
        return result.decision === 'deny' ? 2 : result.decision === 'hold' ? 3 : 0;
    }
    catch (error) {
        const result = isRouting ? { workflowId: routingWorkflowId, ...heldRoutingResult('activation_unverified', 'Verify the active configuration and installed markers.') } : commandResult({ workflowId, decision: 'hold', ruleId: 'cooperative.error', error: error.message });
        output.write(JSON.stringify(shape(result)) + '\n');
        return 1;
    }
}
