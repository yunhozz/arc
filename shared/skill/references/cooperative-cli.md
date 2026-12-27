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

### Prepare the final review

Use the final fingerprint from `status.changeFingerprints.final`; omit `taskId`.
The result `data` repeats `actor`, `descriptor`, `scope` and `changeFingerprint` and adds `verdict`; put `findingIds` only in the prepare arguments.

```json prepare
{
  "requestId": "review-final",
  "expectedRevision": 8,
  "actor": {"id": "operator", "role": "orchestrator"},
  "operation": "review",
  "arguments": {
    "scope": "final",
    "actor": {"id": "reviewer1", "role": "reviewer"},
    "descriptor": {"kind": "source-review", "paths": ["/workspace/example"]},
    "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

### Record the check result

Use the check prepare request ID as `intentId`. Match its Tester, descriptor, scope, task and fingerprint, and use the verdict supported by the actual result.

The outer `actor` is always Orchestrator; the Tester or Reviewer appears only in `result.data.actor`. Record each result once.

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

### Record a final-mode Tester result

Prepare an initial final check after task acceptance and required task checks. For a recheck, set `finalScope` to `recheck` and include the IDs of every open final Tester finding after the Implementer records their resolution.

```json prepare
{
  "requestId": "final-test-1",
  "expectedRevision": 20,
  "actor": {"id": "operator", "role": "orchestrator"},
  "operation": "check",
  "arguments": {
    "scope": "final",
    "actor": {"id": "final-tester-1", "role": "tester"},
    "descriptor": {"kind": "final-test", "finalScope": "initial"},
    "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  }
}
```

Use `failed` and `unmet` for a new failure or unmet criterion. Use `succeeded` and `proven` when the report establishes a pass, or `succeeded` and `unverified` when evidence remains incomplete.

```json result
{
  "requestId": "result-final-test-1",
  "expectedRevision": 21,
  "actor": {"id": "operator", "role": "orchestrator"},
  "intentId": "final-test-1",
  "result": {
    "status": "failed",
    "messageRef": "final-tester-report-1",
    "data": {
      "scope": "final",
      "actor": {"id": "final-tester-1", "role": "tester"},
      "descriptor": {"kind": "final-test", "finalScope": "initial"},
      "changeFingerprint": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "verdict": "unmet"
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

With several plans, `documents` holds one entry per plan, each with `kind: "plan"` and its own `path` and `gitPath`; `documentRevision.documents` lists only the revised plans.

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

### Dispose of an unmatched result

Ask the user to approve the exact entries before recording this. It marks the entries resolved, keeps all history and authorizes no push or merge.

Provide a fresh approval reference and identify each unresolved `unmatched-result` by its intent ID and revision. Each linked intent must be succeeded, failed or cancelled. Every entry must qualify for the disposition to apply.

```json record
{
  "requestId": "dispose-1",
  "expectedRevision": 41,
  "actor": {"id": "operator", "role": "orchestrator"},
  "evidence": {
    "kind": "unresolved-disposition",
    "messageRef": "disposition-evidence-1",
    "data": {
      "approvalRef": "user-approval-disposition-1",
      "entries": [{"intentId": "check-t1", "revision": 12}]
    }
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
| `Final-mode Tester check requires descriptor {kind: "final-test", finalScope: "initial" or "recheck"}` | Use the final Tester descriptor and select the appropriate final scope. |
| `finalScope recheck requires findingIds of resolved final-test findings; initial takes no findingIds` | Use recheck with resolved finding IDs, or initial with no findings. |
| `Final-mode Tester check takes no taskId` | Omit the task ID from the final Tester request. |
| `Initial final review requires concluded final-mode Tester work; open findings: <ids or none>; unrecorded checks: <ids or none>` | Record the pending checks and close the named Tester findings before preparing final review. |
| `The final review has begun; correct final Reviewer findings through Implementer and a final Reviewer recheck` | Send the correction to a final Reviewer recheck. |
| `A follow-up task takes findings of one origin; separate final-test and final-review findings` | Register separate follow-up tasks for each origin. |
| `No intent <intentId> in this workflow; use the requestId of its prepare request as intentId. Nothing was recorded` | Use the prepare request ID of the intended operation. |
| `A <operation> result must be submitted with actor.role "orchestrator"; put the Tester or Reviewer only in result.data.actor. Nothing was recorded` | Submit as Orchestrator and attest the verifier in the result data. |
| `Intent <intentId> already has this result; nothing was recorded` | Use the original result record identified in the response. |
| `Orchestrator records the disposition` | Have Orchestrator submit the approved disposition. |
| `No unresolved unmatched-result for intent <intentId> at revision <revision>` | Use an unresolved entry with the exact intent ID and revision. |
| `Intent <intentId> is missing or not finished; record its actual result first` | Reconcile the linked intent before recording the disposition. |
| `A new user approval is required for each disposition` | Obtain new approval for the exact entries. |
| `A task without followUp requires requiredChecks; register a correction of final findings as a follow-up task with followUp: {findingIds}` | Register the appropriate task contract. |
| `A follow-up task requires requiredChecks: []; the final recheck of its findings replaces task Tester checks` | Leave the task checks empty and prepare the final recheck. |
| `Finding <id> is not a final-test or final-review finding; record the final check or review and open the finding from it` | Link findings to the recorded final verification. |
| `A follow-up task has no task Tester check; recheck its findings with the role that found them` | Prepare the final check or review for the originating role. |
| `Verification actor role must be <role> for <operation>; final findings use a followUp task and a recheck by the role that found them` | Use the required Tester or Reviewer role. |
| `Implementer resolution and a recheck by the role that found the finding required` | Record the resolution at the current fingerprint and prepare the recheck with the originating role. |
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
