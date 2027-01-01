# Standalone pair reference

Read when: the pair runs in standalone mode.

<a id="pair-standalone"></a>
## Standalone pairs

Standalone mode applies only when the marker file `arc-role-platform-routing.prepared.json` is absent from the host's platform home. If it exists but is broken or cannot be read, `pair-open` returns `activation_unverified`.

Every member is native and runs on the host's platform. A bridge member is refused with `pair_unavailable` and `standalone_native_only`. The members, turns, messages and limits of each `kind` stay the same.

A standalone role has no lease: there is no `prepare-dispatch` and no `observe`. The runtime gates that read leases therefore do not apply, and Orchestrator keeps these rules itself:

- Start no second role for the same work, and start no final Reviewer while a `task-fix` or `final-test-fix` pair is open or paused.
- Name a `resume` member only when that agent has really ended its work. For an observation pair, it must be the final-mode Tester whose verification the final review is based on.
- The runtime counts only the slots of pairs. Take the slots of roles outside the pair from the Orchestrator's ledger, and check for a free slot before `pair-open`, before you start a role for `start_member`, and after `wake_member`, before `attach`.

### Record mode

| Work | `recordMode` |
| --- | --- |
| Plan work whose workflow has cooperative records | `cooperative`, with the same conditions as under mixed routing except the dispatch |
| Plan work without cooperative records | `pair-only` |
| Work without a plan, and every question pair | `pair-only` |

- A `pair-only` fix pair follows [Pairs without a plan](pair-without-plan-common.md#pair-without-plan). `final-test-fix` exists only with `cooperative`.
- A task that is registered in the records cannot use `pair-only` (`record_mode_unsupported`). A `task-fix` pair is held with `records_required` when the workflow has records but not this task.
- In `cooperative`, the runtime still checks `prepare accept`. In `pair-only`, it blocks neither acceptance nor a commit.

### Order

| Member | Order |
| --- | --- |
| `now` | `pair-open` without any ID → start the role with its token from `pair-open` in the brief → at once `pair-control` `attach` with `role` and the returned `agentId` → in a `cooperative` pair, record the assignment result with the same agent ID. |
| `on-demand` | Wait for the attention code `start_member` → start the role with its token from `pair-open` → `attach` with `role` and `agentId`. Its turn begins only after `attach`. |
| `resume` | Put the `agentId` of the ended role in `pair-open` → wait for `wake_member` → `attach` with `role` → wake the same agent with the token that `attach` returned. |

NEVER pass `dispatchId` or `prepare` for a standalone member, nor `dispatchId` to `attach`: the answer is `invalid_request`.

**Token.** The first `attach` of a role that had no ID returns `allow` without a token. The role keeps its present token and needs no message about it. DO NOT send `reissue_token` for this, because that makes the token in use invalid. Every later `attach` of the role returns a new token, as under mixed routing.

**Late `attach`.** In a `cooperative` pair, the records name the Implementer by its ID. If the first `work_done` arrives before that ID is known, the relay raises `start_member` for the Implementer, waits up to 5 minutes and then pauses with `native_absent`. Send the missing `attach`: the pair continues without `resume`, and the waiting role needs no wake. DO NOT start a second Implementer for this `start_member`. A `pair-only` pair does not wait for the ID of its `now` member, but `attach` it as early: you need the ID to wake it.

This example opens a pair for a registered plan task:

<!-- pair-example: pair-open -->
```json
{
  "requestId": "T1-pair-1",
  "kind": "task-fix",
  "recordMode": "cooperative",
  "taskId": "T1",
  "hostPlatform": "claude",
  "executionEnvironment": "claude-cli",
  "delegatedBy": {"actorId": "operator", "messageRef": "user-plan-approval-1"},
  "allowedPaths": ["src/example.mts"],
  "criteria": [{"id": "C1", "text": "Empty input returns an empty result"}],
  "checks": [
    {"id": "K1", "descriptor": {"executable": "/abs/bin/node", "args": ["--test", "tests/node/example.test.mjs"], "cwd": "/abs/worktree", "env": {}, "outputs": []}}
  ],
  "members": [
    {"role": "arc_implementer", "part": "fixer", "route": "native", "start": "now"},
    {"role": "arc_tester", "part": "judge", "route": "native", "start": "on-demand"}
  ]
}
```

<!-- pair-example: pair-control -->
```json
{"pairId": "pair-0123456789ab", "requestId": "T1-join-1", "action": "attach", "role": "arc_implementer", "agentId": "<agent ID of the started Implementer>"}
```

After the pair ends, record no event. Free the slots in the ledger once the roles have sent their final reports.
