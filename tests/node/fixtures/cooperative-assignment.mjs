import assert from 'node:assert/strict';
import path from 'node:path';
import {initializeCooperativeWorkflow} from '../../../lib/runtime/bootstrap.mjs';
import {runCooperativeCommand} from '../../../lib/runtime/cooperative.mjs';

export async function prepareCooperativeAssignmentFixture({cwd, workflowId, assignment, commit}) {
  const {taskId, allowedPaths, planRef} = assignment;
  const {approvalRef} = planRef;
  const paths = allowedPaths.map(relative => path.resolve(cwd, relative));
  const documents = planRef.documents.map(({kind, path: gitPath, approvedSha256}) => ({
    kind, path: path.join(cwd, gitPath), gitPath, contentHash: approvedSha256, approvalRef, commit,
  }));
  const actor = {id: 'fixture', role: 'orchestrator'};
  const args = {cwd, workflowId};
  const assertPersisted = result => {
    assert.equal(result.decision, 'allow', JSON.stringify(result));
    assert.equal(result.persisted, true);
    return result.revision;
  };
  let revision = assertPersisted(await initializeCooperativeWorkflow({...args, input: {
    mode: 'plan', planningDepth: planRef.depth === 'Bounded' ? 'Planned' : planRef.depth, actor,
    selection: {messageRef: 'fixture:target', contentHash: documents[0].contentHash},
  }}));
  const run = async (command, requestId, input) => {
    revision = assertPersisted(await runCooperativeCommand({...args, command, input: {
      requestId, expectedRevision: revision, actor, ...input,
    }}));
  };
  const versions = {approvalVersion: 1, documentVersion: 1};
  await run('record', 'fixture:approval', {
    evidence: {kind: 'approval', messageRef: approvalRef, data: {...versions, documents}},
  });
  await run('record', 'fixture:task', {
    evidence: {kind: 'acceptance-evidence', messageRef: 'fixture:task', data: {kind: 'task', task: {
      id: taskId, paths: [...new Set([...paths, ...documents.map(d => d.path)])], criteria: ['Fixture dispatch is prepared'], dependencies: [],
      requiredChecks: [{executable: process.execPath, args: ['--version'], cwd, env: {}, outputs: []}],
      approvalRef, ...versions, scopeVersion: 0, targetVersion: 1,
    }}},
  });
  await run('prepare', 'fixture:assignment', {
    operation: 'assign-agent', taskId,
    arguments: {role: 'implementer', paths, operations: ['edit'], documents, approvalRef, ...versions, correlation: 'fixture:dispatch'},
  });
}
