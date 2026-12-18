# Cooperative CLI examples

Use these inputs with an existing approved plan-mode workflow. See [initial assignment](handoff.md#initial-implementer-assignment-through-the-cooperative-cli) for initialization and tool invocation. Each labelled JSON block is the command's stdin. Replace example values with the observed workspace, approvals and run evidence, including revision numbers from `status` or the latest response and `scopeVersion` and `targetVersion` from `status` fields `state.scopeVersion` and `state.targetVersion`, respectively. Use a unique `requestId` for each new request and keep intent IDs from the corresponding successful prepares. These examples assume one task with one required descriptor and no findings.

## Task lifecycle

1. Register the task with `record`. Include the approved planning documents in the task paths and register any predecessors first.
2. Run `prepare` with `operation: "assign-agent"`. Dispatch the Implementer only after a durable allow and record its assignment result.
3. Review the Implementer result and stage the task's target implementation paths. The change fingerprint includes the index state, so stage before reading `status.changeFingerprints.tasks[taskId]` with `arc_status` `view: "compact"` for check `prepare`.
4. Prepare the check. After the intent is saved, dispatch the independent Tester and record its actual `result`.
5. After Tester passes, stage the task's progress records and all pending approved document revisions it must carry. Prepare acceptance.
6. Prepare the commit using the acceptance ID. After a durable allow, Orchestrator runs the matching focused `git commit` and reconciles the observed full commit OID.

### Register the task

```json record
{
  "requestId": "register-t1",
  "expectedRevision": 4,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "evidence": {
    "kind": "acceptance-evidence",
    "messageRef": "task-contract-t1",
    "data": {
      "kind": "task",
      "task": {
        "id": "T1",
        "paths": [
          "/workspace/example/docs/design.md",
          "/workspace/example/docs/plan.md",
          "/workspace/example/docs/guide.md"
        ],
        "criteria": [
          "T1-C1"
        ],
        "requiredChecks": [
          {
            "executable": "/usr/bin/node",
            "args": [
              "--test",
              "tests/guide.test.mjs"
            ],
            "cwd": "/workspace/example",
            "env": {},
            "outputs": []
          }
        ],
        "dependencies": [],
        "approvalRef": "approval-v1",
        "approvalVersion": 1,
        "documentVersion": 1,
        "scopeVersion": 0,
        "targetVersion": 1
      }
    }
  }
}
```

### Prepare the check

Use the descriptor from registration and the observed staged fingerprint.

```json prepare
{
  "requestId": "check-t1",
  "expectedRevision": 7,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "operation": "check",
  "taskId": "T1",
  "arguments": {
    "scope": "task",
    "actor": {
      "id": "tester-1",
      "role": "tester"
    },
    "descriptor": {
      "executable": "/usr/bin/node",
      "args": [
        "--test",
        "tests/guide.test.mjs"
      ],
      "cwd": "/workspace/example",
      "env": {},
      "outputs": []
    },
    "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### Record the check result

Use the check prepare request ID as `intentId`. Match its Tester, descriptor, scope, task and fingerprint, and use the verdict supported by the actual result.

```json result
{
  "requestId": "result-check-t1",
  "expectedRevision": 8,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "intentId": "check-t1",
  "result": {
    "status": "succeeded",
    "messageRef": "tester-report-t1",
    "data": {
      "actor": {
        "id": "tester-1",
        "role": "tester"
      },
      "descriptor": {
        "executable": "/usr/bin/node",
        "args": [
          "--test",
          "tests/guide.test.mjs"
        ],
        "cwd": "/workspace/example",
        "env": {},
        "outputs": []
      },
      "scope": "task",
      "taskId": "T1",
      "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verdict": "proven"
    }
  }
}
```

### Accept the task

Use the registered criteria, current required check IDs, all task finding IDs and the current fingerprint.

```json prepare
{
  "requestId": "accept-t1",
  "expectedRevision": 9,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "operation": "accept",
  "taskId": "T1",
  "arguments": {
    "messageRef": "reviewed-acceptance-t1",
    "criteria": [
      "T1-C1"
    ],
    "checkIds": [
      "check-t1"
    ],
    "findingIds": [],
    "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### Prepare the commit

Use the acceptance request ID as `acceptanceId`.

```json prepare
{
  "requestId": "commit-t1",
  "expectedRevision": 10,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "operation": "commit",
  "taskId": "T1",
  "arguments": {
    "acceptanceId": "accept-t1"
  }
}
```

### Reconcile the commit

Use the commit prepare request ID as `intentId`.

```json reconcile
{
  "requestId": "reconcile-t1",
  "expectedRevision": 11,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "intentId": "commit-t1",
  "result": {
    "status": "succeeded",
    "messageRef": "observed-commit-t1",
    "data": {
      "commit": "cccccccccccccccccccccccccccccccccccccccc"
    }
  }
}
```

## Revise an approved plan

Use the ARC MCP tools described under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

This example is a separate timeline. Task `T1` is still uncommitted and needs a fresh Implementer after the revision.

1. Resolve any unresolved commit intent. Commit any accepted task that owns a revised document and falls outside the affected task list, or include it in the list with the required approval. Edit the document after user approval.
2. Save the approved copy using `arc_handoff_record_save_revision` with the host `platform`, the absolute checkout path as `cwd`, `slug: "example"`, and `input` containing `sourcePath`, `contentHash`, and `name`.
3. Record one approval with the new `messageRef`, higher `approvalVersion` and `documentVersion`, explicit `affectedTaskIds` and `documentRevision`. Include affected dependents. The original `documents` entries keep their original fields, including `contentHash` and `commit`, with only each `approvalRef` changed to the new `messageRef`. Put the new hashes only in `documentRevision.documents[].contentHash` and use the saved copy paths.
4. Re-register affected tasks in dependency order using the task registration shape above. Match the new approval's reference and both versions.
5. If a fresh Implementer is needed, confirm that the previous Implementer stopped and record `assignment-end` before assigning again. Approval alone never ends an assignment.
6. Run the new `assign-agent` prepare with exactly the `documents`, `approvalRef`, `approvalVersion` and `documentVersion` from the new approval.

### Save the approved revision copy

```json handoff-record
{
  "sourcePath": "/workspace/example/docs/plan.md",
  "contentHash": "sha256:3333333333333333333333333333333333333333333333333333333333333333",
  "name": "plan-v2.md"
}
```

### Record the revised approval

```json record
{
  "requestId": "revise-approval",
  "expectedRevision": 7,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "evidence": {
    "kind": "approval",
    "messageRef": "approval-v2",
    "data": {
      "approvalVersion": 2,
      "documentVersion": 2,
      "affectedTaskIds": [
        "T1"
      ],
      "documents": [
        {
          "kind": "design",
          "path": "/workspace/example/docs/design.md",
          "gitPath": "docs/design.md",
          "contentHash": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
          "approvalRef": "approval-v2",
          "commit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        },
        {
          "kind": "plan",
          "path": "/workspace/example/docs/plan.md",
          "gitPath": "docs/plan.md",
          "contentHash": "sha256:2222222222222222222222222222222222222222222222222222222222222222",
          "approvalRef": "approval-v2",
          "commit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
        }
      ],
      "documentRevision": {
        "documents": [
          {
            "kind": "plan",
            "gitPath": "docs/plan.md",
            "contentHash": "sha256:3333333333333333333333333333333333333333333333333333333333333333",
            "copyPath": "/workspace/example/.git/arc/handoff/example/plan-revisions/plan-v2.md"
          }
        ]
      }
    }
  }
}
```

### End the previous assignment

```json record
{
  "requestId": "end-first-assignment",
  "expectedRevision": 9,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "evidence": {
    "kind": "assignment-end",
    "messageRef": "first-implementer-stopped",
    "data": {
      "intentId": "assign-t1-first",
      "taskId": "T1",
      "agentId": "implementer-1",
      "approvalRef": "approval-v2"
    }
  }
}
```

### Prepare the replacement assignment

```json prepare
{
  "requestId": "assign-t1-replacement",
  "expectedRevision": 10,
  "actor": {
    "id": "operator",
    "role": "orchestrator"
  },
  "operation": "assign-agent",
  "taskId": "T1",
  "arguments": {
    "role": "implementer",
    "paths": [
      "/workspace/example/docs/guide.md"
    ],
    "operations": [
      "edit"
    ],
    "documents": [
      {
        "kind": "design",
        "path": "/workspace/example/docs/design.md",
        "gitPath": "docs/design.md",
        "contentHash": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
        "approvalRef": "approval-v2",
        "commit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      },
      {
        "kind": "plan",
        "path": "/workspace/example/docs/plan.md",
        "gitPath": "docs/plan.md",
        "contentHash": "sha256:2222222222222222222222222222222222222222222222222222222222222222",
        "approvalRef": "approval-v2",
        "commit": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
      }
    ],
    "approvalRef": "approval-v2",
    "approvalVersion": 2,
    "documentVersion": 2,
    "correlation": "t1-replacement"
  }
}
```

## Holds and next actions

Angle-bracket placeholders stand for values from the response. When a stale-revision hold was persisted, resend with a fresh `requestId` and the current `expectedRevision` from the response or a later `status` if the workflow advanced again.

| Runtime reason | Next action |
| --- | --- |
| `Stale verification request; resend with expectedRevision <rev>` | Use the current revision and a fresh `requestId` after a persisted hold. |
| `Orchestrator statement required; actor.role is missing, set actor.role to "orchestrator"` | Have Orchestrator submit the request with its role attestation. |
| `Orchestrator statement required; actor.role must be "orchestrator"` | Have Orchestrator submit the request with its role attestation. |
| `Final scope is review-only; record final-mode Tester results in the plan-level progress record and the canonical handoff record, not as a cooperative check` | Put the results in both records. |
| `Final review takes no taskId` | Omit `taskId` from the cooperative review request. |
| `Final review follows accepted tasks and required task checks; not accepted: <ids>` | Finish the named tasks' checks and acceptance before preparing final review. If there are no registered tasks, the reason ends after `checks`. |
| `Reconcile the existing verification intent <intentId> (status <status>) with result or reconcile before preparing another` | Record the observed outcome of that intent before another prepare. |
| `Stale assignment request; resend with expectedRevision <rev>` | Use the current revision and a fresh `requestId` after a persisted hold. |
| `Task <id> is not registered; record acceptance-evidence with data.kind "task" before assign-agent prepare` | Register the approved task, then prepare the assignment. |
| `Assignment must stay inside approved task and recorded scope; paths outside task <id>: <paths>` | Restrict the assignment to approved task paths. |
| `Assignment must stay inside approved task and recorded scope; paths outside recorded scope version <n>: <paths>` | Restrict the assignment to the current recorded scope. |
| `Current pending approved task and Orchestrator acceptance required; <causes>` | Resolve each reported cause before preparing acceptance. |
| `Exact criteria, current required Tester checks and closed findings required; unrecorded check intents: <ids>` | Record the named check results and verify that every required check and finding is current before acceptance. |
| `Exact criteria, current required Tester checks and closed findings required` | Match the registered criteria, supply current passing check evidence and close findings through the required rechecks. |
| `Unresolved: <items>` | Inspect the `status` items and resolve the named intents, pending Planner stages, unresolved entries or pending revisions through their own procedures. |
| `Stale request; resend with expectedRevision <rev>` | Use the current revision and a fresh `requestId` after a persisted hold. |

Acceptance lists applicable causes in order: `expectedRevision must be <rev>`, `actor.role must be "orchestrator"`, `task <id> is not registered`, `task <id> has no current approval`, `task <id> status is <status>`, `existing acceptance <acceptanceId>`, `task <id> is already committed`. An unregistered task stops the list at that cause. The runtime joins causes with `; `.

`Unresolved` joins applicable item groups with `; `: `<intentId> (<operation>, <status>)` entries separated by `, `, `pending planner stages: <stage ids>`, `unresolved entries: <n>` and `pending revisions: <n>`.
