# Pair trouble

Read when: a pair pauses, raises an `attention` or must be cancelled, its relay stops, a call returns `relay_busy`, or a native role ends without a message.

**A native role that ended without a message.** The host's completion notice reaches only Orchestrator. If the pair has not ended, call `attach` with the member's `role`, then wake the same agent and give it the new token; `attach` makes the old token invalid. The [first `attach` of a standalone role](pair-standalone-common.md#pair-standalone) also needs its `agentId` and returns no token: wake that role with the token it already has. Do this even while the pair is still `open`. If the role ends without a message again, call `attach` again: the second counted `attach` in a turn ends the pair as `escalated` with `execution_failed`. The first `attach` after `pair-open` of a native `now` member is not counted. After each `attach`, read `arc_pair_status` and wake the role only if the pair has not ended. The relay itself notices only a role that has made no pair call for its turn 5 minutes after the turn or its `attach` began. A call up to 5 minutes before the turn counts too, unless the role sent its last message or a counted `attach` came after it. The relay then pauses the pair with `native_absent`, or ends it with `execution_failed` after a counted `attach`; a role that ended after such a call shows up only at the turn limit (`turn_overdue`). When the last text of a role has the line `pair turn sent`, it has sent its message: keep that text and do nothing until `wake_member` or the end of the pair.

**A stopped relay.** If the relay of an `open` pair has stopped, `arc_pair_status`, `pair_wait`, an accepted `pair_send` and `arc_pair_control` each start it again, once per call. Only `arc_pair_status` does not start a relay that never started (`relay.generation` is `0`): `pair-open` is still running or was cut off, so follow the rule for a cut-off call in [Opening a pair](pair-procedure-common.md#opening-a-pair). When a relay stops a second time, the pair pauses with `relay_lost`. A relay counts as stopped when its process is gone and its last sign of life is more than 30 seconds old, so `relay.alive` can be `false` for a short time before a call starts it. If it stays `false` after that although `relay.generation` is not `0`, the start fails: read `arc_pair_status` again, and if it keeps failing, tell the user.

**A paused pair.** The relay has stopped and starts again on `resume`. Handle the reason in `pauseReason` and the detail in `attention` first. `resume_condition_unmet` means that the condition below is not met. It also answers a `resume` that was sent for an earlier stop or while the pair is not paused: read the current `pauseReason` and `attention`, then send a new request.

| `pauseReason` | Before `resume` |
| --- | --- |
| `requested` | Finish the commit or other work the pause was for. |
| `staging` | Stage only the paths in `attention.paths`. The turn does not count as a fix. A listed path that does not differ from HEAD cannot be staged, and `resume` keeps returning `resume_condition_unmet`: cancel the pair. After the last pass of a final-stage pair, [After the last pass](pair-final-stage-common.md#after-the-last-pass) applies. |
| `native_absent` | The role made no pair call from 5 minutes before its turn until 5 minutes after it. Use `attach` instead of `resume`, then wake the role with the new token. With attention code `start_member`, or if a standalone role has no ID yet, follow [Standalone pairs](pair-standalone-common.md#pair-standalone): the token stays the same. A role that sent its message and ended its turn on `end_turn` is not this case; the pair shows `wake_member` at its next turn. |
| `turn_overdue` | Pass `extendMinutes` (1 to 60), or cancel the pair. |
| `out_of_scope_change` | Find out who changed `attention.paths`. Then pass a `note`; `resume` accepts the current content of those files as the new baseline. If a new file belongs to the assignment and only its directory lacks the final `/` in `allowedPaths`, DO NOT resume: cancel the pair and open a new one with the correct path, as [Ending and acceptance](pair-procedure-common.md#ending-and-acceptance) says. If the rules there do not let you close an assignment that already succeeded, no new pair can open: continue without a pair and relay the results as before. |
| `content_changed` | In a pair with questions to an Architect, an approved document changed: see [When a question pair stops](pair-questions-common.md#when-a-question-pair-stops). In an observation pair, see [When a file changes during an observation](pair-observation-common.md#when-a-file-changes-during-an-observation). In a fix pair, the verdict does not count, because the files changed during the check. `resume` starts a new verification. While a passed final-stage pair waits for its confirmation, [After the last pass](pair-final-stage-common.md#after-the-last-pass) applies. |
| `baseline_worktree`, `deferred_overlap`, `secret_detected`, or `environment_blocked` with attention code `member_hold` | Resolve what the role reported and pass a `note` that says what changed. The same role gets a new turn with that note. |
| `environment_blocked` with another code | Remove the cause that the code or `detail` names, such as an expired login. If it cannot be removed, cancel the pair. |
| `capacity_exhausted` | Free a slot. |
| `relay_lost` | The relay stopped twice. Check the state, then resume. |
| `delivery_uncertain` | It is unclear whether a bridge received its turn. `resume` works only if the bridge did start that turn; otherwise cancel the pair. |
| `record_held` | The cooperative records refused a request, or HEAD moved (`head_changed`). Remove the cause named in `attention`. For `fingerprint_unavailable` in an observation pair, see [When a file changes during an observation](pair-observation-common.md#when-a-file-changes-during-an-observation). |

<!-- pair-example: pair-control -->
```json
{"pairId": "pair-0123456789ab", "requestId": "T1-resume-1", "action": "resume", "note": "The port is free again."}
```

<!-- pair-example: pair-control -->
```json
{"pairId": "pair-0123456789ab", "requestId": "T1-attach-1", "action": "attach", "role": "arc_implementer"}
```

Use a new `requestId` for each new control request. After `relay_busy`, read `arc_pair_status` first. The code has three causes:

- No answer came within 10 seconds. The request stays pending: repeat the same `requestId` with the same content. The repeated call returns the answer once there is one.
- The relay could not start. Repeat the same request in the same way; this tries the start again. If it keeps failing, tell the user.
- ARC refused to cancel a running bridge. This answer is final for that `requestId`, in an open and in a paused pair. When a repeated `cancel` still returns `relay_busy`, check the bridge dispatch, then send `cancel` with a new `requestId`. DO NOT decide this by `relay.alive`: the relay of a paused pair ends right after its answer.

A `cancel` or `pause` that overlaps the last pass can return `relay_busy` and then `pair_closed`. The pair ended first; follow the result in `arc_pair_status`.

A repeated `attach` or `reissue_token` returns `allow` without the token, as does the first `attach` of a standalone role, which keeps its token. In the other cases, get one with a new `reissue_token` request for that role. DO NOT send a new `attach` for this, because it can count as another wake.

`cancel` stops a running bridge and ends the pair as `cancelled`. A waiting native role receives `ended`; a working one learns it at its next pair call, so stop it with the host's own function if it must stop at once. Changed files stay. If `attention.code` is `checks_not_closed`, record the listed checks as cancelled yourself.
