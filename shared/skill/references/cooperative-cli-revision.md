# Cooperative CLI revision examples

Read when: an approved plan is revised, an assignment is ended or discarded, or a version transition is needed.

For the task registration shape, see [Register the task](cooperative-cli.md#register-the-task).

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
