import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateCooperativeCommand } from '../../lib/runtime/cooperative-schema.mjs';
import { sharedText } from './fixtures/effective-doc.mjs';

test('the batch documentation names every allowed tool and stop', async () => {
  const {BATCH_TOOL, BATCH_TOOLS} = await import('../../lib/mcp/tools.mjs');
  const text = fs.readFileSync(new URL('../../shared/skill/references/coordination-common.md', import.meta.url), 'utf8');
  assert.ok(text.includes(`| \`${BATCH_TOOL.name}\` | None: MCP only |`));
  const section = text.split('<a id="coordination-arc-batch"></a>')[1]?.split(/^<a id=/m)[0] ?? '';
  for (const name of [...BATCH_TOOLS, '$revision', '$dispatchId:<n>', 'step_not_allowed', 'server_error', 'time_limit', 'brief_input_required', 'uncertain']) {
    assert.ok(section.includes(name), name);
  }
});

test('Codex pair calls handle watch answers and use allowed batch tools', async () => {
  const markdown = fs.readFileSync(new URL('../../codex/skill/references/pair-collaboration.md', import.meta.url), 'utf8');
  const section = markdown.split('<a id="codex-pair-calls"></a>')[1]?.split(/^<a id=/m)[0];
  const block = section?.match(/^```js\n([\s\S]*?)^```$/m);
  assert.ok(block, 'missing wait script under codex-pair-calls');

  const {BATCH_TOOLS} = await import('../../lib/mcp/tools.mjs');
  const batches = [...section.matchAll(/^(\d+)\. (.*`arc_batch`.*)$/gm)];
  assert.equal(batches.length, 3);
  const batchTools = new Map();
  for (const [, step, line] of batches) {
    const tail = line.split('`arc_batch`')[1].split(/\. (?:In the same `exec`,|Then call )|, then the wait script/)[0];
    const names = [...tail.matchAll(/`(arc_[a-z_]+)`/g)].map(([, name]) => name);
    assert.ok(names.length >= 2, line);
    for (const name of names) assert.ok(BATCH_TOOLS.includes(name), name);
    batchTools.set(step, names);
  }
  assert.deepEqual({
    step1StoresBase: /^1\. .*store `\{platform, cwd, workflow\}` .* as `base`/m.test(section),
    step3BatchesPairOpen: batchTools.get('3').includes('arc_pair_open'),
  }, {step1StoresBase: true, step3BatchesPairOpen: false});

  const script = block[1].replace('<new ID>', 'wake-request');
  const run = new Function('tools', 'load', 'text', `return (async () => {\n${script}\n})();`);
  const pairId = 'pair-0123456789ab';
  const base = {platform: 'codex', cwd: '/example', workflow: 'example'};
  const pair = {tokens: {watch: 'watch-token', arc_implementer: 'implementer-token', arc_tester: 'tester-token'}};
  const waiting = {status: 'waiting'};
  const ended = {status: 'ended', pairId, state: 'passed', endReason: 'verified'};
  const paused = {status: 'paused', pairId, pauseReason: 'requested'};
  const wake = {status: 'attention', pairId, code: 'wake_member', role: 'arc_implementer'};
  const start = {status: 'attention', pairId, code: 'start_member', role: 'arc_tester', dispatchId: 'test-dispatch'};
  const attached = {exitCode: 0, result: {workflowId: 'example', decision: 'allow', pairId, token: 'renewed-token'}};
  const wrap = value => ({content: [{type: 'text', text: JSON.stringify(value)}], isError: false});
  const waitCall = ['pair_wait', {tokens: ['watch-token']}];
  const attachCall = ['arc_pair_control', {...base, input: {pairId, requestId: 'wake-request', action: 'attach', role: 'arc_implementer'}}];

  for (const {answers, calls, output} of [
    {answers: [waiting, ended], calls: [waitCall, waitCall], output: [ended]},
    {answers: [wake], calls: [waitCall, attachCall], output: [wake, attached]},
    {answers: [start], calls: [waitCall], output: [start, 'tester-token']},
    {answers: [paused], calls: [waitCall], output: [paused]},
    {answers: [ended], calls: [waitCall], output: [ended]},
  ]) {
    const actualCalls = [], actualOutput = [];
    const tools = {
      async mcp__arc_pair__pair_wait(input) {
        actualCalls.push(['pair_wait', input]);
        assert.ok(answers.length, 'unexpected extra pair_wait');
        return wrap(answers.shift());
      },
      async mcp__arc__arc_pair_control(input) {
        actualCalls.push(['arc_pair_control', input]);
        return wrap(attached);
      },
    };
    await run(tools, key => ({pair, base})[key], value => actualOutput.push(value));
    assert.deepEqual(actualCalls, calls);
    assert.deepEqual(actualOutput, output);
  }
});

test('cooperative CLI examples cover the task lifecycle and pass input validation', () => {
  const markdown = ['cooperative-cli.md', 'cooperative-cli-revision.md'].map(file => {
    const guide = new URL(`../../shared/skill/references/${file}`, import.meta.url);
    assert.ok(fs.existsSync(guide), `${file} is missing`);
    return fs.readFileSync(guide, 'utf8');
  }).join('\n');
  const blocks = [...markdown.matchAll(/^```json (\S+)\s*\r?\n([\s\S]*?)^```$/gm)];
  assert.ok(blocks.length, 'expected command-labelled JSON examples');

  const examples = new Set();
  for (const [, command, body] of blocks) {
    const input = JSON.parse(body);
    if (command === 'handoff-record') {
      assert.deepEqual(Object.keys(input).sort(), ['contentHash', 'name', 'sourcePath']);
      assert.match(input.contentHash, /^sha256:[a-f0-9]{64}$/);
      assert.match(input.sourcePath, /^\//);
      assert.ok(typeof input.name === 'string' && input.name.length);
    } else {
      validateCooperativeCommand({ command, input });
    }
    if (command === 'record') {
      if (input.evidence.kind === 'unresolved-disposition') examples.add('unresolved disposition');
      if (input.evidence.kind === 'acceptance-evidence') examples.add('task registration');
      if (input.evidence.kind === 'approval' && input.evidence.data.documentRevision) {
        examples.add('document revision approval');
      }
    } else if (command === 'prepare') {
      examples.add(`prepare ${input.operation}`);
      if (input.arguments?.descriptor?.kind === 'final-test') examples.add('prepare final-mode Tester check');
    } else {
      examples.add(command);
      if (input.result?.data?.descriptor?.kind === 'final-test') examples.add('record final-mode Tester result');
    }
  }

  for (const example of ['task registration', 'document revision approval', 'handoff-record',
    'prepare check', 'prepare review', 'prepare final-mode Tester check', 'record final-mode Tester result', 'unresolved disposition', 'prepare accept', 'prepare commit', 'result', 'reconcile']) {
    assert.ok(examples.has(example), `missing example: ${example}`);
  }
});

// The documents show where an ID goes. The runtime takes only real IDs.
const exampleInput = json => JSON.parse(json.replaceAll(/"(dispatchId|agentId)": "<[^"]*>"/g, '"$1": "example-id"'));

test('pair collaboration examples match the runtime checks', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems, parsePairBlock} = await import('../../lib/runtime/pair-relay.mjs');
  const {pairRecord} = await import('./pair-fixtures.mjs');
  const text = sharedText('pair-collaboration');
  const examples = [...text.matchAll(/<!-- pair-example: (pair-[a-z]+) -->\s*```json\n([\s\S]*?)\n```/g)];
  assert.deepEqual([...new Set(examples.map(([, command]) => command))].sort(), ['pair-control', 'pair-open', 'pair-status']);
  for (const [, command, json] of examples) assert.deepEqual(pairInputProblems(command, exampleInput(json)), [], command);
  const block = parsePairBlock(text.slice(0, text.lastIndexOf('<!-- arc-pair-message:end -->') + 29));
  const pair = pairRecord({checks: [{id: 'K1', descriptor: {}}], turn: {...pairRecord().turn, seq: 2, actor: 'arc_tester', next: 'verify'}});
  assert.deepEqual(messageProblems({pair, role: 'arc_tester', ...block}), []);
});

test('final-stage pair documentation matches the runtime', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems} = await import('../../lib/runtime/pair-relay.mjs');
  const {member, pairRecord} = await import('./pair-fixtures.mjs');
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = sharedText('pair-collaboration'), verification = read('verification-common.md');
  for (const anchor of ['pair-final-stage', 'pair-without-plan']) assert.ok(text.includes(`<a id="${anchor}"></a>`), anchor);
  const opens = [...text.matchAll(/<!-- pair-example: pair-open -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => exampleInput(json));
  assert.deepEqual([...new Set(opens.map(input => input.kind))].sort(), ['draft-questions', 'final-test-fix', 'review-fix', 'review-observation', 'task-fix']);
  for (const input of opens) assert.deepEqual(pairInputProblems('pair-open', input), [], input.kind);
  const {taskId, mode, finalScope} = opens.find(input => input.kind === 'final-test-fix').members.find(({part}) => part === 'judge').prepare;
  assert.deepEqual({taskId, mode, finalScope}, {taskId: 'final', mode: 'final', finalScope: 'recheck'});
  const messages = [...text.matchAll(/<!-- pair-message-example -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(messages.map(message => message.kind).sort(), ['answer', 'question', 'verdict']);
  const members = [member('arc_implementer'), member('arc_reviewer', {start: 'resume', dispatchId: 'rev-1'}), member('arc_tester', {part: 'confirmer', start: 'resume'})];
  const requests = [{id: 'Q1', from: 'arc_reviewer', to: 'arc_implementer', questionRef: 'pair:q', answerRef: null, command: null, exitCode: null, contentFingerprint: null, evidencePath: null, limits: null}];
  for (const {kind, seq, body} of messages) {
    const answering = kind === 'answer', actor = answering ? 'arc_implementer' : 'arc_reviewer';
    const pair = pairRecord({kind: 'review-fix', findings: [{id: 'X1', severity: 'high'}], members, requests: answering ? requests : [], turn: {...pairRecord().turn, seq, actor, next: answering ? 'answer' : 'verify'}});
    assert.deepEqual(messageProblems({pair, role: actor, seq, kind, body}), [], kind);
  }
  assert.ok(verification.includes('`descriptor: {kind: "final-test", finalScope: "staged"}`'));
  assert.ok(!text.includes('This release opens pairs only for one plan task'));
});

test('the linked worktree rule also covers work without a plan', () => {
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const item = read('pair-final-stage-common.md').split('\n').find(line => line.startsWith('- In a linked worktree, ')) ?? '';
  assert.match(item, /For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief\.$/);
  assert.match(read('pair-without-plan-common.md'), /The linked worktree condition of \[Final-stage pairs\]\(pair-final-stage-common\.md#pair-final-stage\) also applies/);
});

test('question and standalone pair documentation matches the runtime', async () => {
  const {pairInputProblems} = await import('../../lib/runtime/pair-service.mjs');
  const {messageProblems} = await import('../../lib/runtime/pair-relay.mjs');
  const {member, pairRecord} = await import('./pair-fixtures.mjs');
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = sharedText('pair-collaboration'), planning = read('planning-common.md');
  for (const anchor of ['pair-questions', 'pair-standalone']) assert.ok(text.includes(`<a id="${anchor}"></a>`), anchor);
  const opens = [...text.matchAll(/<!-- pair-example: pair-open -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => exampleInput(json));
  assert.equal(opens.filter(input => input.members.every(entry => entry.route === 'native' && !entry.dispatchId && !entry.agentId)).length, 1);
  for (const input of opens) assert.deepEqual(pairInputProblems('pair-open', input), [], input.kind);
  const messages = [...text.matchAll(/<!-- pair-question-example -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(messages.map(message => message.kind).sort(), ['answer', 'answer', 'question', 'submitted']);
  const members = [member('arc_planner', {part: 'asker', dispatchId: 'p-1'}), member('arc_scouter', {part: 'answerer', start: 'on-demand', dispatchId: null}), member('arc_architect', {part: 'answerer', start: 'resume', dispatchId: 'a-1'})];
  for (const {kind, seq, body} of messages) {
    const actor = kind !== 'answer' ? 'arc_planner' : body.answers[0].class === 'fact' ? 'arc_scouter' : 'arc_architect';
    const pair = pairRecord({kind: 'draft-questions', recordMode: 'pair-only', members, checks: [], questionScope: {directories: ['src/'], web: false, checkIds: []}, turn: {...pairRecord().turn, seq, actor, next: kind === 'answer' ? 'answer' : 'work'}});
    assert.deepEqual(messageProblems({pair, role: actor, seq, kind, body, questionIds: (body.answers ?? []).map(answer => answer.questionId)}), [], kind);
  }
  assert.match(planning, /A question to that Architect is not parallel drafting/);
  assert.ok(!text.includes('Handle planning questions'));
});

test('observation pair documentation keeps earlier verdicts', () => {
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const text = sharedText('pair-collaboration');
  assert.ok(text.includes('<a id="pair-observation"></a>'));
  assert.match(text, /An observation changes no earlier verdict/);
  assert.match(text, /This release opens all six pair kinds/);
  assert.match(read('verification-common.md'), /pair-observation-common\.md#pair-observation/);
});

test('observation pair messages match the runtime', async () => {
  const {messageProblems} = await import('../../lib/runtime/pair-relay.mjs');
  const {member, pairRecord} = await import('./pair-fixtures.mjs');
  const text = sharedText('pair-collaboration');
  const open = [...text.matchAll(/<!-- pair-example: pair-open -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json))
    .find(input => input.kind === 'review-observation');
  assert.ok(open, 'missing pair-open example');
  const messages = [...text.matchAll(/<!-- pair-observation-example -->\s*```json\n([\s\S]*?)\n```/g)].map(([, json]) => JSON.parse(json));
  assert.deepEqual(messages.map(message => message.kind).sort(), ['answer', 'question']);
  const members = [member('arc_reviewer', {part: 'asker', dispatchId: 'r-1'}), member('arc_tester', {part: 'answerer', start: 'resume', dispatchId: 't-1'})];
  for (const {kind, seq, body} of messages) {
    const answering = kind === 'answer', actor = answering ? 'arc_tester' : 'arc_reviewer';
    const pair = pairRecord({kind: open.kind, recordMode: open.recordMode, members, checks: open.checks, questionScope: open.questionScope,
      turn: {...pairRecord().turn, seq, actor, next: answering ? 'answer' : 'work'}});
    assert.deepEqual(messageProblems({pair, role: actor, seq, kind, body, questionIds: (body.answers ?? []).map(answer => answer.questionId)}), [], kind);
  }
});

test('the unresolved hold and the bridge read limit name their procedures', () => {
  const read = name => fs.readFileSync(new URL(`../../shared/skill/references/${name}`, import.meta.url), 'utf8');
  const row = read('cooperative-cli.md').split('\n').find(line => line.startsWith('| `Unresolved: <items>` |')) ?? '';
  assert.match(row, /unresolved entries \(\[Dispose of an unmatched result\]\(cooperative-cli-revision\.md#dispose-of-an-unmatched-result\)\)/);
  assert.match(read('cooperative-cli-revision.md'), /^#+ Dispose of an unmatched result$/m);
  assert.match(read('coordination-common.md'), /no read access outside the worktree, except the review folder of a Reviewer in a linked worktree under \[Final-stage pairs\]\(pair-final-stage-common\.md#pair-final-stage\)\./);
});
