import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import * as runtime from '../../lib/runtime/command.mjs';
import {createTempGitRepo} from './fixtures/temp-git-repo.mjs';

const workflowId = 'version-transition';
const actor = {id: 'operator', role: 'orchestrator'};
const sha256 = content => 'sha256:' + createHash('sha256').update(content).digest('hex');

async function driftRuntimeHash(t) {
  const files = {'design.md': '# Design\n', 'plan.md': '# Plan\n'};
  const cwd = await createTempGitRepo(t, {files});
  const run = (command, input) => runtime.executeWorkflowRequest({command, cwd, workflowId, input});
  const initialized = await run('init', {
    mode: 'plan',
    planningDepth: 'Planned',
    actor,
    selection: {messageRef: 'user:target', contentHash: sha256('target')},
  });
  assert.equal(initialized.exitCode, 0, JSON.stringify(initialized.result));
  const initial = (await run('status')).result.state;
  const documents = ['design', 'plan'].map(kind => {
    const gitPath = kind + '.md';
    return {kind, path: path.join(cwd, gitPath), gitPath, contentHash: sha256(files[gitPath]),
      approvalRef: 'user:plan', commit: initial.target.head};
  });
  const approved = await run('record', {
    requestId: 'plan-approved', expectedRevision: 0, actor,
    evidence: {kind: 'approval', messageRef: 'user:plan', data: {approvalVersion: 1, documentVersion: 1, documents}},
  });
  assert.equal(approved.exitCode, 0, JSON.stringify(approved.result));

  const statePath = path.join(initial.target.gitCommonDir, 'arc', 'workflows', workflowId, 'state.json');
  const state = JSON.parse(await fs.readFile(statePath, 'utf8'));
  const to = {...state.versions};
  const from = {...to, runtimeHash: 'sha256:' + '0'.repeat(64)};
  state.versions = from;
  await fs.writeFile(statePath, JSON.stringify(state));
  return {run, from, to, revision: state.revision};
}

test('hash-only version change asks for a version transition', async t => {
  const {run, from, to} = await driftRuntimeHash(t);
  const {result, exitCode} = await run('status');
  assert.equal(exitCode, 3);
  assert.equal(result.decision, 'hold');
  assert.ok(result.ruleIds.includes('cooperative.versions'));
  assert.deepEqual(result.versionChange, {from, to, blockers: []});
  assert.deepEqual(result.nextActions, ['record-version-transition']);
});

test('approved version-transition record is allowed', async t => {
  const {run, from, to, revision} = await driftRuntimeHash(t);
  const {result, exitCode} = await run('record', {
    requestId: 'runtime-upgrade', expectedRevision: revision, actor,
    evidence: {kind: 'version-transition', messageRef: 'operator:transition',
      data: {from, to, approvalRef: 'user:runtime-upgrade'}},
  });
  assert.equal(exitCode, 0, JSON.stringify(result));
  assert.equal(result.decision, 'allow');
  assert.ok(result.ruleIds.includes('cooperative.version-transition'));
});
