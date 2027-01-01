# Pair procedure

Read when: Orchestrator is about to open a pair.

<a id="pair-orchestrator"></a>
## Orchestrator procedure

Only Orchestrator opens, controls and ends a pair. Use `arc_pair_open`, `arc_pair_status` and `arc_pair_control` on server `arc`. How to wait and how to wake a native role on each host is in [platform support](pair-collaboration.md#pair-support).

### Opening a pair

This section describes the pair of a plan task. [Final-stage pairs](pair-final-stage-common.md#pair-final-stage), [Pairs without a plan](pair-without-plan-common.md#pair-without-plan), [Question pairs](pair-questions-common.md#pair-questions) and [Standalone pairs](pair-standalone-common.md#pair-standalone) state their differences.

Open a pair for a plan task that needs a Tester when all of these hold:

- [Support and fallback](pair-collaboration-common.md#pair-support) allows the combination.
- The task is registered in the cooperative records, and its `assign-agent` intent is prepared but its result is not yet recorded. HEAD equals the recorded target.
- `checks` lists the registered `requiredChecks` in the same order, each with an ID, and `allowedPaths` equals the assigned paths in worktree-relative form. A directory in `allowedPaths` ends with `/`; without it, the entry means one file. `pair-open` refuses the wrong form only for a path that already exists.
- No open or paused pair in that worktree has overlapping `allowedPaths`.
- The host's limit has room for the two slots that the pair holds, or one slot when both members are bridges. The Implementer's own reservation is one of these slots. A fix pair of three also holds two slots, or one when all three are bridges.

A pair whose Implementer is native cannot be open or paused beside a fix pair with a bridge member in the same worktree (`worktree_busy`). Beside a question pair, it is refused only while a bridge member of that pair runs.

This example has a native Implementer and a bridge Tester:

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
  "criteria": [
    {"id": "C1", "text": "Empty input returns an empty result"},
    {"id": "C2", "text": "The screen matches the approved design", "deferToFinal": true}
  ],
  "checks": [
    {"id": "K1", "descriptor": {"executable": "/abs/bin/node", "args": ["--test", "tests/node/example.test.mjs"], "cwd": "/abs/worktree", "env": {}, "outputs": []}}
  ],
  "members": [
    {"role": "arc_implementer", "part": "fixer", "route": "native", "start": "now", "dispatchId": "<dispatch ID of the Implementer>"},
    {"role": "arc_tester", "part": "judge", "route": "bridge", "start": "on-demand", "prepare": {"mode": "task", "allowedPaths": [], "uiSurfaces": ["none"]}, "brief": "<complete Tester brief>"}
  ]
}
```

`delegatedBy.actorId` is the Orchestrator actor of the cooperative records. The table shows the order under mixed routing. The Implementer always has `start: "now"`. On a Claude host, give a native Tester of a `task-fix` pair `start: "now"` too; it waits with `pair_wait`. In every other case prefer `"on-demand"` for the Tester, so that it starts at its first turn.

| Member | Order |
| --- | --- |
| Native, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` → spawn with the returned token in the brief → `observe` `started` → record the assignment result. |
| Bridge, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` and `brief`. `pair-open` runs the Implementer's first turn itself and returns the outcome in `started`. DO NOT call `run-dispatch`. Record the assignment result at once, before any other step. |
| Bridge, `on-demand` | Put the `prepare-dispatch` input in `prepare` and the full brief in `brief`. The relay adds `role`, `taskId` and `requestId`, then prepares and starts the role at its turn. Complete the access check before `pair-open` and include its `toolAccess`. |
| Native, `on-demand` | With `prepare`: `pair-open` → wait for `start_member`, whose attention carries `dispatchId` → spawn the role with its token from `pair-open` and a complete pair brief → `observe` `started`. Send no `prepare-dispatch` and no `attach`. Prefer this order. A member that needs UI skills or tool access has no `prepare` and keeps the order below. If the pair ends before you spawn the role, DO NOT spawn it: a `cancel` of the pair also cancels this dispatch, and after any other end you cancel it with `arc_cancel`. Without `prepare`: Wait for the attention code `start_member` → `prepare-dispatch` → `pair-control` `attach` with `role` and `dispatchId` → spawn with the token that `attach` returned → `observe` `started`. `start_member` stays visible until `started` is recorded; DO NOT start a second role. |

- `tokens` holds one token for each native member and the `watch` token for Orchestrator. They are shown only once. Put a member token only in that member's own brief, NEVER in a bridge brief, a message or a record. If a token is lost, use `reissue_token`; the old token becomes invalid.
- ARC attaches [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) to the first turn of a bridge member, and the TDD text for an Implementer. Leave them out of its brief. `pair-open` refuses a brief that exceeds 196608 bytes together with these texts and returns `pair_unavailable` with `pair_reference_unavailable` when it cannot read them. In a question pair, the brief of a bridge member still carries the text of [Question pairs](pair-questions-common.md#pair-questions) instead of a link, under [coordination](coordination-common.md#coordination-context-discipline-and-handoffs). The brief of a native member cites [Pair roles](pair-collaboration-common.md#pair-roles) and [Pair messages](pair-collaboration-common.md#pair-messages) and names the `pairId`, the token, every criterion ID, and, for a Tester, every check ID with its command. `pair_wait` names the check IDs of a turn but repeats neither the commands nor the criteria. In a question pair, the brief also cites [Question pairs](pair-questions-common.md#pair-questions) and has no criteria or checks; in an observation pair, it names the checks that may be asked for.
- In the cooperative records a native role is identified by its agent ID and a bridge role by its `dispatchId`. The relay cannot record an assignment. Without the Implementer's assignment record, it cannot record that a finding is resolved and pauses with `record_held`.
- If the first bridge run is rejected, `pair-open` returns that rejection and the pair ends as `failed` with `relay_failed`. Handle the assignment under the ordinary rules.
- If the `pair-open` call was cut off, read `arc_pair_status` before anything else. If `relay.generation` of the open pair is `0`, its relay never started and `pair-open` may still be running: DO NOT send `reissue_token` yet, and read the status again after about a minute. If it is still `0`, send `reissue_token` with `role: "watch"`, which also starts the relay. Once the relay has started, use `reissue_token` for every token you did not receive.

### While the pair is open

Wait as [platform support](pair-collaboration.md#pair-support) describes. `pair-status` with `waitMs` returns when a listed pair pauses, ends or has an `attention`, or when the time elapses. List only the pairs you are waiting for: one that is already paused makes the call return at once.

<!-- pair-example: pair-status -->
```json
{"pairIds": ["pair-0123456789ab"], "waitMs": 3900000}
```

A `pair-status` wait of the CLI lasts at most 65 minutes, which covers the longest turn. A wait through MCP keeps the platform limit.

The relay prepares and records the task's checks and resolves its findings on Orchestrator's behalf. In a final-stage pair, this includes the final recheck, the Reviewer's recheck and the staged check. DO NOT record those yourself, and DO NOT run, resume or complete a member dispatch directly: `run-dispatch`, `resume` and a native `completed` event are held with `pair_owns_dispatch`. A `cancel` of a member dispatch, or a `failed` or `cancelled` event for it, ends the pair as `cancelled` with `member_cancelled`.

When a pair pauses, raises an `attention` or must be cancelled, see [pair trouble](pair-trouble-common.md#pair-trouble).

### Commits while a pair is open

Before any commit in a worktree, pause every pair there, whichever task the commit belongs to:

1. Send `pause` for each open pair. It takes effect after the current turn is finished and recorded, so the call usually answers `relay_busy`; the request stays pending.
2. Wait until `arc_pair_status` shows each pair as `paused`.
3. Commit and `reconcile` in the usual order.
4. Send `resume` for each pair that you paused.

In a [question pair](pair-questions-common.md#pair-questions), the turn of a native asking role has no time limit, so `pause` may take effect only when that role sends its next message. If the commit cannot wait, send `cancel` with a new `requestId`: it ends the pair during that turn, and the changed files stay. At its next pair call the asking role learns that the pair has ended: `pair_wait` returns `ended`, and `pair_send` returns `pair_closed`. It then finishes the draft or review without the pair and sends it in its final report, or reports the questions that remain. For a draft, you can then open a [following pair](pair-questions-common.md#following-question-pair); a Reviewer cannot join one, because it starts only with `now`.

NEVER commit during a running turn. A running bridge can then fail with `permission_violation_observed`, which ends the pair as `escalated` with `execution_failed`. Otherwise a fix pair pauses with `record_held`, and the checks of an interrupted verification do not count: after `resume`, Tester must repeat them. A commit that is not part of the cooperative records cannot be reconciled: the pair stays in `record_held` after every `resume` and can only be cancelled.

### Ending and acceptance

A pair ends as `passed`, `escalated`, `failed` or `cancelled`. Under mixed routing, record the native `completed` event for each native member only then, with its UI evidence when required. For a role whose last turn ended on `end_turn`, read its messages and the text of that turn as its final report, then record `completed`. DO NOT wake it for a report. A `resume` member gets no event.

A question pair has nothing to accept: its `acceptance` is `null`. Review the draft in the final report as usual; [After an observation pair](pair-observation-common.md#after-an-observation-pair) covers a review. The acceptance checks below are for fix pairs.

A passed pair is not acceptance. Before acceptance, check in `arc_pair_status` that `contentMatches` and `requiredChecksPassed` are true, that `openFindingIds` and `outOfScopePaths` are empty, that `stagingConfirmRequired` is false and that the user decided every finding in `deferredFindingIds`, then read the diff. Read `state` and all these values together from one answer: only `state: "passed"` counts, and `contentMatches` and `requiredChecksPassed` can already be true while `stagingConfirmRequired` is true. For a `review-fix` pair, read what `requiredChecksPassed` means in [Final-stage pairs](pair-final-stage-common.md#pair-final-stage). [Pairs without a plan](pair-without-plan-common.md#pair-without-plan) has the only exception.

Pass the `pairId` in `pairIds`, because `arc_pair_status` without it lists only open and paused pairs. `false` can also mean that the facts could not be read. After these checks, `prepare accept`, the commit and `reconcile` stay as they are. After a final-stage pair, first stage what is still unstaged in the follow-up task's paths, once, and pass exactly the finding IDs of its `followUp` in `findingIds`, without the failures that the relay recorded itself.

After any other end, read `endReason`, `attention` and the cooperative records, tell the user what stopped the pair and continue in the ordinary way. With cooperative records, a new pair for the same task needs a new assignment and, under mixed routing, a new dispatch. First close the old assignment under the [assignment rules](handoff.md#initial-implementer-assignment-through-the-cooperative-cli): `assignment-end` for a succeeded one, which needs a later approved document revision that affects the task, or `assignment-discard` for an unresolved one. While a `task-fix` or `final-test-fix` pair is open or paused, mixed routing holds the final Reviewer with `final_review_dispatch_active`. While any pair is open or paused, ARC refuses to replace the runtime or change Mixed routing. A `review-fix` pair already has its Reviewer: another Reviewer request for the same task ID is denied with `duplicate_dispatch`, and `final_review_dispatch_active` appears beside it only while an Implementer or Tester of the plan work is active.
