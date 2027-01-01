# Plan revisions and version transitions

Read when: an approved plan is revised, an assignment is ended or discarded, or a version transition is needed.

For the request inputs, see [Revise an approved plan](cooperative-cli-revision.md#revise-an-approved-plan).

For an execution-time revision:

1. Resolve any unresolved commit intent. For an accepted task that owns a revised document and falls outside `affectedTaskIds`, commit the task through its existing approval or include it in the affected task list with the required approval. Edit the document after user approval.
2. Save its approved copy with `handoff-record save-revision`.
3. Record one approval with a new `messageRef`, higher `approvalVersion` and `documentVersion`, explicit `affectedTaskIds` and `documentRevision: {documents: [{kind, gitPath, contentHash, copyPath}]}`. Keep the original `documents` set, including each original `contentHash` and `commit`, and change only each `documents[].approvalRef` to the new `messageRef`. Put the new hashes in `documentRevision.documents[].contentHash` only.
4. Re-record affected tasks in dependency order. Match their `approvalRef`, `approvalVersion` and `documentVersion` to that approval.
5. When a contract revision requires a fresh Implementer, confirm that the previous Implementer stopped and record `kind: "assignment-end"` with `data: {intentId, taskId, agentId, approvalRef}` before the new assignment; approval alone never ends an assignment.
6. In the new `assign-agent` prepare, use the same `documents`, `approvalRef`, `approvalVersion` and `documentVersion` as the new approval.

Discard an assignment intent that stays `prepared`, `unknown` or `mismatch` with `record` `kind: "assignment-discard"` and `data: {intentId, taskId, agentId, endedRef, approvalRef}`. Every discard needs explicit user approval and evidence that the role ended or never started; Full Auto never decides it. Use `agentId: null` only when the role never started and no agent ID was recorded. A discard changes no file, check, acceptance or commit, keeps the discarded agent out of verification and permits a new assignment under the existing conditions. NEVER record another result for a discarded intent. On `cooperative.assignment-active`, read `conflicts` for the blocking intents and their next actions.

After an ARC update holds a workflow with `cooperative.versions`, first confirm that its running roles have ended, show the user `versionChange` and, after explicit user approval, record `kind: "version-transition"` with `data: {from, to, approvalRef}`. Each transition needs a new approval and moves only the same workflow in the same checkout at the recorded HEAD. Document approvals, committed tasks and assignments stay; uncommitted tasks need new Tester checks and acceptance, and the final review runs again. Record the result of a stale check, when it is needed as history, before preparing its replacement. Blockers hold the transition: record an unexecuted commit as `failed`, record the result of any other unresolved commit, external or other intent with the previous ARC version, and start a new workflow when planning is incomplete or the version labels differ. Changing the installed version needs its own user approval.

A new workflow cannot take over the approvals or committed tasks of another workflow. Prefer the version transition. When the workflow record is missing or the work moves to another machine, write a new plan that covers only the remaining work, obtain its approvals, commit it and start a new workflow from that HEAD.
