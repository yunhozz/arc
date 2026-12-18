import assert from 'node:assert/strict';
import test from 'node:test';
import * as runtime from '../../lib/runtime/command.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';


const cwd = process.cwd();
const workflowId = 'fixture';
const routingInput = {hostPlatform: 'claude', executionEnvironment: 'claude-cli'};
const routing = (...invalidFields) => ({
  exitCode: 2, decision: 'deny', reasons: ['invalid_request'], invalidFields,
});
const cooperative = {exitCode: 1, decision: 'hold', ruleIds: ['cooperative.error']};
const handoff = {exitCode: 1, decision: 'hold', reasonCode: 'handoff_write_failed'};
const cases = [
  ['R1', {command: 'prepare-dispatch', cwd: 'rel/p', workflowId, input: routingInput}, routing(['cwd', 'invalid_value'])],
  ['R2', {command: 'prepare-dispatch', cwd: '/tmp/a/../b', workflowId, input: routingInput}, routing(['cwd', 'invalid_value'])],
  ['R3', {command: 'prepare-dispatch', cwd, workflowId: 'Bad ID!', input: routingInput}, routing(['workflow', 'invalid_value'])],
  ['R4', {command: 'observe', cwd, input: routingInput}, routing(['workflow', 'missing'])],
  ['R5', {command: 'routing-status', cwd}, routing(['input', 'invalid_value'])],
  ['R6', {command: 'cancel', cwd, workflowId}, routing(['input', 'invalid_value'])],
  ['R7', {command: 'cleanup-dispatches', cwd}, routing()],
  ['R8', {command: 'cancel', cwd, workflowId, input: {...routingInput, extra: true}}, routing(['dispatchId', 'missing'], ['extra', 'not_allowed'])],
  ['C1', {command: 'status', cwd: 'rel/p', workflowId}, cooperative],
  ['C2', {command: 'record', cwd, workflowId: 'Bad ID!', input: {}}, cooperative],
  ['C3', {command: 'record', cwd, workflowId}, cooperative],
  ['C4', {command: 'status', cwd, workflowId, input: {}}, cooperative],
  ['H1', {command: 'handoff-record write', cwd: 'rel/p', slug: 'fixture', input: {content: 'x'}}, {...handoff, fallback: 'inline'}],
  ['H2', {command: 'handoff-record write', cwd, input: {content: 'x'}}, {...handoff, fallback: 'inline'}],
  ['H3', {command: 'handoff-record save-revision', cwd, slug: 'fixture', input: {sourcePath: 'x'}}, handoff],
  ['U1', {command: 'bogus'}, cooperative],
];

async function runArgv({command, cwd, workflowId, slug, input}, extraArgs = []) {
  const args = command.split(' ');
  if (cwd !== undefined) args.push('--cwd', cwd);
  if (workflowId !== undefined) args.push('--workflow', workflowId);
  if (slug !== undefined) args.push('--slug', slug);
  if (input !== undefined || !['status', 'record', 'bogus'].includes(command)) args.push('--input', '-');
  args.push(...extraArgs);
  let out = '';
  const exitCode = await runtime.runWorkflowCommand(args, {
    env: {},
    input: input === undefined ? '' : JSON.stringify(input),
    output: {write: chunk => { out += chunk; }},
  });
  return {exitCode, result: JSON.parse(out)};
}

function outcome({exitCode, result}) {
  const {decision, ruleIds, reasonCode, reasons, invalidFields, fallback} = result;
  return {
    exitCode, decision,
    ...(ruleIds && {ruleIds}),
    ...(reasonCode && {reasonCode}),
    ...(reasons && {
      reasons: reasons.map(({code}) => code),
      invalidFields: (invalidFields ?? []).map(({field, problem}) => [field, problem]),
    }),
    ...(fallback && {fallback}),
  };
}

for (const [id, request, expected] of cases) {
  test(`argv ${id}`, async () => assert.deepEqual(outcome(await runArgv(request)), expected));
}

test('argv R-argv rejects an unknown option', async () => {
  const request = {command: 'cancel', cwd, workflowId, input: routingInput};
  assert.deepEqual(outcome(await runArgv(request, ['--bogus', 'x'])), routing(['bogus', 'not_allowed']));
});

for (const [id, request, expected] of cases) {
  test(`API ${id}`, async () => assert.deepEqual(outcome(await runtime.executeWorkflowRequest(request, {env: {}})), expected));
}

test('bridge child guard rejects routing through the API', async () => {
  const options = {env: {ARC_BRIDGE_CHILD: '1'}};
  const guarded = await runtime.executeWorkflowRequest({command: 'routing-status', cwd}, options);
  assert.equal(guarded.exitCode, 2);
  assert.equal(guarded.result.decision, 'deny');
  assert.equal(guarded.result.workflowId, null);
  assert.equal(guarded.result.message, 'Routing commands are not available inside a bridge child.');
  const request = {command: 'status', cwd: 'rel/p', workflowId};
  assert.deepEqual(outcome(await runtime.executeWorkflowRequest(request, options)), cooperative);
});

test('valid commands return the same result as argv', async t => {
  const cwd = await createTempGitRepo(t);
  const actor = {id: 'operator', role: 'orchestrator'};
  const selection = {messageRef: 'user:target', contentHash: 'sha256:' + 'a'.repeat(64)};
  for (const [command, input] of [
    ['init', {mode: 'plan', actor, selection}],
    ['status', undefined],
    ['record', {requestId: 'note', expectedRevision: 0, actor, evidence: {kind: 'note', messageRef: 'operator:note', data: {value: 1}}}],
  ]) {
    const request = {command, cwd, input};
    const api = await runtime.executeWorkflowRequest({...request, workflowId: 'api-workflow'});
    const argv = await runArgv({...request, workflowId: 'argv-workflow'});
    assert.equal(argv.exitCode, 0);
    assert.equal(api.exitCode, 0);
    assert.equal(JSON.stringify(api).replaceAll('api-workflow', 'argv-workflow'), JSON.stringify(argv));
  }
});
