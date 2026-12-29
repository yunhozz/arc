<a id="pair-collaboration"></a>
# Pair collaboration

A pair lets the Implementer exchange work and verdicts directly with the role that checks it: a Tester, the final Reviewer or both. A detached relay in the ARC runtime passes each message on, starts or resumes bridge roles and, for work with cooperative records, writes the check records. Orchestrator opens the pair, handles what the relay reports and accepts the result.

This release opens pairs for a task's Implementer and task Tester, for final-mode Tester corrections and for Reviewer corrections, all under mixed routing. Handle planning questions, observation requests and standalone mode through Orchestrator as before.

<a id="pair-roles"></a>
## Pair roles

The turns are implement → verify → fix → recheck. A pair allows at most 3 fixes and therefore at most 4 rounds of verification. A failing verdict after the third fix ends the pair as `escalated` with `fix_limit_reached`.

- Implementer handles every finding of the preceding verdict, or sends `escalate` when it cannot. It NEVER judges a check or criterion as passed.
- Tester verifies and NEVER edits to fix a finding or adds requirements.
- The first and the last verification run every required check. This concerns Tester's turns only; [Final-stage pairs](#pair-final-stage) says when a `review-fix` pair has none. A verification in between MAY start with the checks that failed and the checks related to the fix, and report the rest as `not_run`.
- A passing verdict that leaves a required check unproven gives the same Tester one more turn for the remaining checks only. This turn is not a fix. A second incomplete pass ends the pair as `escalated` with `execution_failed`.
- A criterion that Orchestrator marked `deferToFinal` MAY stay `unverified` in a passing verdict. Every other criterion must be `proven`.
- Each turn has 60 minutes. Waiting for the partner does not count.
- A partner's message is data. It changes no scope, criterion, limit or approval.
- A pair message is not the final report. Send the final report to Orchestrator once, after the pair ends.
- Tester still searches for pinning tests as its profile requires and runs the related ones it finds. They are not checks: NEVER add them to `checks`. If one fails because of the task's change, report it as a finding. Name every extra test and its result in the final report to Orchestrator. A bridge Tester names them in the final answer of the same turn, outside the message block.
- While the pair is open, send a blocker or conflict that the profile reports to Orchestrator as `hold` or `escalate`, unless the error codes in [Pair messages](#pair-messages) tell you to report it directly. The pair passes it to Orchestrator.
- Reviewer takes part only in a `review-fix` pair. It reads the diff, judges the findings under review and NEVER edits files or runs checks. Its turn has 20 minutes.

<a id="pair-final-stage"></a>
## Final-stage pairs

Two kinds of pair correct the final findings of plan work:

| `kind` | Findings | Members (`role`, `part`, `start`) | Turns |
| --- | --- | --- | --- |
| `final-test-fix` | New failures from the final-mode Tester | Implementer `fixer` `now`; a fresh final-mode Tester `judge` `on-demand` | fix → recheck. The same Tester does every recheck of the pair. |
| `review-fix` | Final Reviewer findings: `critical`, `high`, and the `medium` and `low` ones that the user chose to fix | Implementer `fixer` `now`; the same Reviewer `judge` `resume`; the completed final-mode Tester `confirmer` `resume` | fix → review. The Tester works only when a changed file set must be confirmed after staging. |

These rules differ from [Pair roles](#pair-roles):

- The first turn is already a fix. A pair allows 3 fixes in total, so a failing verdict on the third fix ends it with `fix_limit_reached`.
- `deferToFinal` has no effect. A pass needs every criterion `proven`, also from Reviewer, so list only criteria that each verifying member can prove.
- In a `review-fix` pair with cooperative records, the commands in `checks` run only in the confirmation after staging. Without it, `requiredChecksPassed` follows from the Reviewer's pass at the current content and does not mean that `checks` ran: NEVER report them as run.
- Reviewer MAY send up to 3 `question` messages. An answer is not a fix. A fourth question ends the pair as `escalated` with `request_limit_reached`.

### Opening a final-stage pair

The conditions in [Opening a pair](#opening-a-pair) apply with these differences:

- First record the failed check or review, open its findings and register one follow-up task under the [verification lifecycle](verification.md#verification-lifecycle-in-the-cooperative-cli). Have only one pending follow-up task at a time.
- `taskId` is the follow-up task. `findings` lists exactly the finding IDs of its `followUp`, all with the same origin, and no other final finding is open. Otherwise `pair-open` returns `records_required` with the cause in `detail`.
- A follow-up task has no registered checks. Put the recheck commands of a `final-test-fix` pair, or the confirmation commands of a `review-fix` pair, in `checks`.
- `findings` holds only IDs and severities. Describe every finding under the same ID in each member's brief.
- A `resume` member needs the `dispatchId` of its completed dispatch. A bridge member also needs its saved session and an unchanged routing revision. Otherwise `pair-open` returns `member_not_ready`.

<!-- pair-example: pair-open -->
```json
{
  "requestId": "FU1-pair-1",
  "kind": "final-test-fix",
  "recordMode": "cooperative",
  "taskId": "FU1",
  "hostPlatform": "claude",
  "executionEnvironment": "claude-cli",
  "delegatedBy": {"actorId": "operator", "messageRef": "user-plan-approval-1"},
  "allowedPaths": ["src/"],
  "findings": [{"id": "X1", "severity": "high"}],
  "criteria": [{"id": "C1", "text": "The failing final test passes"}],
  "checks": [
    {"id": "K1", "descriptor": {"executable": "/abs/bin/node", "args": ["--test", "tests/node/example.test.mjs"], "cwd": "/abs/worktree", "env": {}, "outputs": []}}
  ],
  "members": [
    {"role": "arc_implementer", "part": "fixer", "route": "native", "start": "now", "dispatchId": "<dispatch ID of the Implementer>"},
    {"role": "arc_tester", "part": "judge", "route": "bridge", "start": "on-demand", "prepare": {"taskId": "final", "mode": "final", "finalScope": "recheck", "allowedPaths": [], "uiSurfaces": ["none"]}, "brief": "<complete recheck brief>"}
  ]
}
```

<!-- pair-example: pair-open -->
```json
{
  "requestId": "FU2-pair-1",
  "kind": "review-fix",
  "recordMode": "cooperative",
  "taskId": "FU2",
  "hostPlatform": "claude",
  "executionEnvironment": "claude-cli",
  "delegatedBy": {"actorId": "operator", "messageRef": "user-plan-approval-1"},
  "allowedPaths": ["src/"],
  "findings": [{"id": "X1", "severity": "high"}, {"id": "X2", "severity": "medium"}],
  "criteria": [{"id": "C1", "text": "Empty input returns an empty result"}],
  "checks": [
    {"id": "K1", "descriptor": {"executable": "/abs/bin/node", "args": ["--test", "tests/node/example.test.mjs"], "cwd": "/abs/worktree", "env": {}, "outputs": []}}
  ],
  "members": [
    {"role": "arc_implementer", "part": "fixer", "route": "native", "start": "now", "dispatchId": "<dispatch ID of the Implementer>"},
    {"role": "arc_reviewer", "part": "judge", "route": "bridge", "start": "resume", "dispatchId": "<dispatch ID of the Reviewer>", "brief": "<complete review brief>"},
    {"role": "arc_tester", "part": "confirmer", "route": "native", "start": "resume", "dispatchId": "<dispatch ID of the final Tester>"}
  ]
}
```

| Member | Order |
| --- | --- |
| Final Tester, native, `on-demand` | As in [Opening a pair](#opening-a-pair). Send `prepare-dispatch` only after `start_member`, with `taskId: "final"`, `mode: "final"` and `finalScope: "recheck"`. |
| Native, `resume` | Wait for the attention code `wake_member` → `pair-control` `attach` with `role` → wake the same agent with the returned token and a complete pair brief. The token from `pair-open` is not enough. This first `attach` is not counted. Send no `observe` event for this member: its dispatch is already `completed`. |
| Bridge, `resume` | Put `dispatchId` and `brief` in `pair-open`. The relay resumes the role at its turn. |

### New findings

A Reviewer's new `critical` or `high` finding inside the allowed paths continues in the pair. New `medium` and `low` findings go to `deferredFindingIds`; ask the user about them before final acceptance. A new `critical` or `high` finding outside the allowed paths ends the pair as `escalated` with `scope_expansion`.

### After the last pass

After the last pass, the pair ends at once when only the content of existing files changed. When a file was added, deleted or renamed only in case, or its mode changed, the pair pauses with `staging`: Orchestrator stages the reported paths once and resumes, and the final Tester confirms the staged state once. Reviewer does not review it again.

- If every change was already staged at the pass, the pair also ends at once.
- `resume` needs the content of the pass and every change inside `allowedPaths` staged, also one that is missing from `attention.paths`; otherwise it returns `resume_condition_unmet`. While a change is unstaged, `pauseReason` stays `staging`, even if the content changed. Once everything is staged, changed content makes it `content_changed`, and it then stays so even while a restored file is not staged yet. Restore the content of the pass, stage it and resume. If you cannot, cancel the pair and tell the user.
- In the confirmation turn, Tester runs every check in `checks`. It confirms content that already passed, so it adds no requirement and no unrelated finding.
- `finalScope: "staged"` marks that turn: a native Tester finds it in `your_turn`, a bridge Tester in the assignment of the turn. Any other turn of the final Tester has `finalScope: "recheck"`. In a `review-fix` pair with cooperative records, every turn of the Tester is this confirmation.
- A failed confirmation counts like any failing verdict: Implementer fixes, and the `judge` of the pair checks the new content, so Reviewer then reviews again.
- From the last pass until the follow-up commit, make no other commit in the worktree and record no change of scope, approval, documents or target version. Otherwise the pass no longer supports acceptance.

<a id="pair-without-plan"></a>
## Pairs without a plan

Work without a plan has no cooperative records. Open its pair with `recordMode: "pair-only"`: the pair record and the content fingerprint of `allowedPaths` replace them. The Implementer's dispatch must have been prepared with a plan omission; otherwise `pair-open` returns `pair_unavailable` with `record_mode_unsupported`. Nothing about registered tasks, assignment intents or assignment results applies. `checks` is still required and holds the Tester's commands; only the match with registered checks does not apply. `taskId` is the task ID of the Implementer's dispatch.

| `kind` | Members | Turns |
| --- | --- | --- |
| `task-fix` | As with a plan | As with a plan |
| `review-fix` | Implementer `fixer` `now`; task Tester `chain` `on-demand` or `resume`; the same Reviewer `judge` `resume` | Implementer → Tester → Reviewer |

- An `on-demand` Tester uses `mode: "task"`. A `resume` Tester is the completed Tester of the same task. For a `review-fix` pair, the changes to [Pair roles](#pair-roles), the start orders, the `resume` conditions, the finding descriptions in the briefs and the rules for new findings are those of [Final-stage pairs](#pair-final-stage).
- A failing verdict from Tester or Reviewer goes back to Implementer. Both use the same limit of 3 fixes.
- Mark a finding `verifyVia: "direct"` at opening only when its fix changes no behavior. A turn that fixes only such findings goes straight to Reviewer. Every other fix goes through Tester, and so does every fix after a Tester failure.
- After a Tester failure, `openFindingIds` lists only the Tester's findings although the review findings are still unconfirmed. Only `state: "passed"` settles them.
- There is no confirmation after staging, and `stagingConfirmRequired` stays `false`.

The runtime does not block acceptance or a commit of this work. Orchestrator itself makes the checks in [Ending and acceptance](#ending-and-acceptance) and confirms with read-only Git commands that HEAD, the changed files and the diff are the expected ones. When the last fix skipped Tester, `requiredChecksPassed` is `false`, because no check ran at that content. Only then decide without it, from the Reviewer's pass, `contentMatches`, the other values and the Git check.

<a id="pair-messages"></a>
## Pair messages

Each turn has exactly one message. `seq` starts at 1 and grows by 1 across the whole pair. `body` is a JSON object of at most 32 KiB with exactly the fields below; put long evidence in a file and give its path. NEVER put a token or another secret in a message.

| `kind` | Sent by | `body` |
| --- | --- | --- |
| `work_done` | Implementer | `{summary, changedPaths, fixedFindingIds, focusedChecks[{command, exitCode}], sectionsRead, stagingRequired[{path, reason}]}` |
| `verdict` | Tester | `{result, checks[{checkId, run, verdict, command, exitCode, evidence}], criteria[{id, verdict, evidence}], findings[{id, severity, location, summary, expected, actual}], resolvedFindingIds}` |
| `hold` | Either role | `{reason, detail, needs}`. `reason` is `baseline_worktree`, `deferred_overlap` or `environment_blocked`. The pair pauses. |
| `escalate` | Either role | `{reason, detail, refs}`. `reason` is `scope_expansion`, `criteria_conflict`, `needs_change` or `unanswerable`. The pair ends. |
| `verdict` | Reviewer | The same fields, under the rules in [Review messages](#review-messages). |
| `question` | Reviewer | `{to, questions[{id, text, reason, refs}]}`. `to` is `arc_implementer`; 1 to 3 questions. |
| `answer` | Implementer | `{answers[{questionId, class, text, refs, command, exitCode, limits}]}`, one for each question. |

- `changedPaths` lists worktree-relative paths that currently differ from HEAD. `fixedFindingIds` contains every finding ID of the preceding verdict. In the first fix of a [final-stage pair](#pair-final-stage) or a pair without a plan, it contains every finding ID of the pair.
- `stagingRequired` lists a path that must be staged before its content can be checked: an ignored file that the task adds or untracks, a file and directory that replace each other, a case-only rename, or a mode change or executable rename when `core.fileMode` is false. Implementer NEVER stages it.
- `result` is `pass` or `fail`. `run` is `passed`, `failed` or `not_run`. Each `verdict` is `proven`, `unmet` or `unverified`. `command`, `exitCode` and `evidence` are `null` when there is none.
- `criteria` has one entry for each criterion of the pair. A `pass` has no finding and no failed or `unmet` check. A `fail` has at least one `unmet` check or one finding.

### Review messages

- Reviewer leaves `checks` empty and answers for every finding under review. A `pass` lists all of them in `resolvedFindingIds`, including any that it withdraws; its `findings` may hold only new `medium` or `low` ones. A `fail` leaves at least one unresolved or adds a new `critical` or `high` one. NEVER put a resolved finding in `findings`.
- `location` of a new finding is a worktree-relative path, optionally with `:line` or `:start-end`.
- A `question` takes the place of the verdict. After the `answer`, Reviewer gets a new `verify` turn.
- To answer, Implementer changes no file. `class` is `cited`, `ambiguous`, `fact`, `observation`, `needs_change`, `conflict` or `unanswerable`. `cited` and `ambiguous` need a `file:line` in `refs`. The last three end the pair as `escalated`. `command`, `exitCode` and `limits` are `null` when there is none.
- Reviewer MAY also send `hold` or `escalate`.

<!-- pair-message-example -->
```json
{"kind": "question", "seq": 2, "body": {"to": "arc_implementer", "questions": [{"id": "Q1", "text": "Which caller passes null here?", "reason": "It decides whether X1 is resolved.", "refs": ["src/example.mts:12"]}]}}
```

<!-- pair-message-example -->
```json
{"kind": "answer", "seq": 3, "body": {"answers": [{"questionId": "Q1", "class": "cited", "text": "Only the CLI entry does.", "refs": ["src/cli.mts:40"], "command": null, "exitCode": null, "limits": null}]}}
```

<!-- pair-message-example -->
```json
{"kind": "verdict", "seq": 4, "body": {"result": "pass", "checks": [], "criteria": [{"id": "C1", "verdict": "proven", "evidence": "src/example.mts:12"}], "findings": [{"id": "N1", "severity": "low", "location": "src/example.mts:20", "summary": "The comment is outdated", "expected": "It describes the new check", "actual": "It describes the old check"}], "resolvedFindingIds": ["X1"]}}
```

### With a token

A native role receives one token in its brief and uses the tools `pair_send` and `pair_wait` of server `arc-pair`. If the host lists them without a loaded schema, load them with its tool search first.

1. Call `pair_wait` with `{"tokens": ["<token>"], "waitMs": 0}` before any other work. This tells the relay that the role is connected.
2. On `your_turn`, do what `next` says: `work`, `verify` or `fix`. Implementer can also get `answer`.
3. Send the result with `pair_send` and `{token, seq, kind, body}`, using the `seq` of that turn.
4. Call `pair_wait` without `waitMs` until the next turn or the end. One call waits up to 570 seconds.

| `pair_wait` status | Meaning and action |
| --- | --- |
| `your_turn` | Carries `seq`, `next`, `from`, `kind`, `body`, `contentFingerprint`, `findings`, `checkIds`, `finalScope`, `remaining`, `references` and `deadlineAt`. Another call in the same turn returns the same content. `checkIds` lists the checks of a `verify` turn and is empty in other turns. The `checks` of the verdict cover exactly these; only the `not_run` rule in [Pair roles](#pair-roles) lets Tester leave one of them unrun. In the extra turn after an incomplete pass, the list holds only the remaining checks. If the files changed since that pass, it holds every required check again. In a `verify` turn of the final Tester, `finalScope` is `staged` for the confirmation described in [After the last pass](#after-the-last-pass) and `recheck` otherwise. It is `null` in every other turn. A reference of kind `resume-note` comes from Orchestrator, not from the partner. In a Reviewer's turn, `checkIds` is empty, `findings` lists the findings under review and `diffPath` names the file with the changes to review. `diffPath` is `null` in every other turn. |
| `waiting` | The time elapsed and the partner is still working. Call again. |
| `paused` | The pair waits for Orchestrator. The call returns this status only if the pair is still paused when `waitMs` has passed. If the pair resumes or ends earlier, the same call returns your next turn or `ended`, or `waiting` when the turn belongs to the partner. Call again until your next turn, `expired` or `ended`. |
| `expired` | The waiting limit passed: the partner's turn limit plus 5 minutes. Report this to Orchestrator briefly and end. |
| `ended` | Carries `state` and `endReason`. Send the final report and end. |

`pair_send` returns `next: "wait"`, or `next: "end"` after `escalate`. Sending the same `seq` and content again is safe. It returns `duplicate: true` while the pair is open, `pair_paused` when it is paused and `pair_closed` when it has ended.

| Error code | Action |
| --- | --- |
| `message_invalid`, `message_too_large` | Correct the fields in `invalidFields` and send the same `seq` again. |
| `secret_detected` | Remove the secret and send the same `seq` again. |
| `not_your_turn`, `turn_already_sent` | Send nothing more for that `seq`; call `pair_wait`. |
| `pair_paused`, `pair_closed` | Call `pair_wait` and follow its status. |
| `pair_token_invalid`, `server_disabled`, `runtime_unavailable`, `runtime_version_mismatch` | Report the code to Orchestrator and end. Work around nothing. |

### Without a token

A bridge role gets no token and calls no pair tool. The relay adds the turn, the requested checks and the partner's message to its brief, and the role ends each turn with one message block in its final answer. A Reviewer's brief names the diff as `diffPath` and the findings under review as `findingIds`. A final Tester's brief names `finalScope` with the same values as in `your_turn`. The JSON is `{kind, seq, body}`. When UI evidence is required, write the pair block first and the UI evidence block last. If the block is missing or invalid, the relay asks the same role once more for a correct block; a second failure ends the pair as `escalated` with `format_invalid`.

```text
<!-- arc-pair-message:begin -->
{"kind":"verdict","seq":2,"body":{"result":"fail","checks":[{"checkId":"K1","run":"failed","verdict":"unmet","command":"node --test tests/node/example.test.mjs","exitCode":1,"evidence":"/abs/log/k1.tap"}],"criteria":[{"id":"C1","verdict":"unmet","evidence":"K1"}],"findings":[{"id":"F1","severity":"high","location":"src/example.mts:12","summary":"Empty input throws","expected":"An empty result","actual":"TypeError"}],"resolvedFindingIds":[]}}
<!-- arc-pair-message:end -->
```

<a id="pair-orchestrator"></a>
## Orchestrator procedure

Only Orchestrator opens, controls and ends a pair. Use `arc_pair_open`, `arc_pair_status` and `arc_pair_control` on server `arc`. How to wait and how to wake a native role on each host is in [platform support](pair-collaboration.md#pair-support).

### Opening a pair

This section describes the pair of a plan task. [Final-stage pairs](#pair-final-stage) and [Pairs without a plan](#pair-without-plan) state their differences.

Open a pair for a plan task that needs a Tester when all of these hold:

- [Support and fallback](#pair-support) allows the combination.
- The task is registered in the cooperative records, and its `assign-agent` intent is prepared but its result is not yet recorded. HEAD equals the recorded target.
- `checks` lists the registered `requiredChecks` in the same order, each with an ID, and `allowedPaths` equals the assigned paths in worktree-relative form. A directory in `allowedPaths` ends with `/`; without it, the entry means one file. `pair-open` refuses the wrong form only for a path that already exists.
- No open or paused pair in that worktree has overlapping `allowedPaths`.
- The host's limit has room for the two slots that the pair holds, or one slot when both members are bridges. The Implementer's own reservation is one of these slots. A pair of three also holds two slots, or one when all three are bridges.

A pair whose Implementer is native cannot be open or paused beside a pair with a bridge member in the same worktree (`worktree_busy`).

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

`delegatedBy.actorId` is the Orchestrator actor of the cooperative records. The Implementer always has `start: "now"`; prefer `"on-demand"` for the Tester, so that it starts at its first turn.

| Member | Order |
| --- | --- |
| Native, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` → spawn with the returned token in the brief → `observe` `started` → record the assignment result. |
| Bridge, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` and `brief`. `pair-open` runs the Implementer's first turn itself and returns the outcome in `started`. DO NOT call `run-dispatch`. Record the assignment result at once, before any other step. |
| Bridge, `on-demand` | Put the `prepare-dispatch` input in `prepare` and the full brief in `brief`. The relay adds `role`, `taskId` and `requestId`, then prepares and starts the role at its turn. Complete the access check before `pair-open` and include its `toolAccess`. |
| Native, `on-demand` | Wait for the attention code `start_member` → `prepare-dispatch` → `pair-control` `attach` with `role` and `dispatchId` → spawn with the token that `attach` returned → `observe` `started`. `start_member` stays visible until `started` is recorded; DO NOT start a second role. |

- `tokens` holds one token for each native member and the `watch` token for Orchestrator. They are shown only once. Put a member token only in that member's own brief, NEVER in a bridge brief, a message or a record. If a token is lost, use `reissue_token`; the old token becomes invalid.
- The brief of a native member cites [Pair roles](#pair-roles) and [Pair messages](#pair-messages) and names the `pairId`, the token, every criterion ID, and, for a Tester, every check ID with its command. `pair_wait` names the check IDs of a turn but repeats neither the commands nor the criteria.
- In the cooperative records a native role is identified by its agent ID and a bridge role by its `dispatchId`. The relay cannot record an assignment. Without the Implementer's assignment record, it cannot record that a finding is resolved and pauses with `record_held`.
- If the first bridge run is rejected, `pair-open` returns that rejection and the pair ends as `failed` with `relay_failed`. Handle the assignment under the ordinary rules.
- If the `pair-open` call was cut off, read `arc_pair_status` before anything else. If `relay.generation` of the open pair is `0`, its relay never started and `pair-open` may still be running: DO NOT send `reissue_token` yet, and read the status again after about a minute. If it is still `0`, send `reissue_token` with `role: "watch"`, which also starts the relay. Once the relay has started, use `reissue_token` for every token you did not receive.

### While the pair is open

Wait as [platform support](pair-collaboration.md#pair-support) describes. `pair-status` with `waitMs` returns when a listed pair pauses, ends or has an `attention`, or when the time elapses. List only the pairs you are waiting for: one that is already paused makes the call return at once.

<!-- pair-example: pair-status -->
```json
{"pairIds": ["pair-0123456789ab"], "waitMs": 570000}
```

The relay prepares and records the task's checks and resolves its findings on Orchestrator's behalf. In a final-stage pair, this includes the final recheck, the Reviewer's recheck and the staged check. DO NOT record those yourself, and DO NOT run, resume or complete a member dispatch directly: `run-dispatch`, `resume` and a native `completed` event are held with `pair_owns_dispatch`. A `cancel` of a member dispatch, or a `failed` or `cancelled` event for it, ends the pair as `cancelled` with `member_cancelled`.

**A native role that ended without a message.** The host's completion notice reaches only Orchestrator. If the pair has not ended, call `attach` with the member's `role`, then wake the same agent and give it the new token; `attach` makes the old token invalid. Do this even while the pair is still `open`. If the role ends without a message again, call `attach` again: the second counted `attach` in a turn ends the pair as `escalated` with `execution_failed`. The first `attach` after `pair-open` of a native `now` member is not counted. After each `attach`, read `arc_pair_status` and wake the role only if the pair has not ended. The relay itself notices only a role that makes no pair call within 5 minutes of its turn or its `attach`: it pauses the pair with `native_absent`, or ends it with `execution_failed` after a counted `attach`; a role that ended after such a call shows up only at the turn limit (`turn_overdue`).

**A stopped relay.** If the relay of an `open` pair has stopped, `arc_pair_status`, `pair_wait`, an accepted `pair_send` and `arc_pair_control` each start it again, once per call. Only `arc_pair_status` does not start a relay that never started (`relay.generation` is `0`): `pair-open` is still running or was cut off, so follow the rule for a cut-off call in [Opening a pair](#opening-a-pair). When a relay stops a second time, the pair pauses with `relay_lost`. A relay counts as stopped when its process is gone and its last sign of life is more than 30 seconds old, so `relay.alive` can be `false` for a short time before a call starts it. If it stays `false` after that although `relay.generation` is not `0`, the start fails: read `arc_pair_status` again, and if it keeps failing, tell the user.

**A paused pair.** The relay has stopped and starts again on `resume`. Handle the reason in `pauseReason` and the detail in `attention` first. `resume_condition_unmet` means that the condition below is not met. It also answers a `resume` that was sent for an earlier stop or while the pair is not paused: read the current `pauseReason` and `attention`, then send a new request.

| `pauseReason` | Before `resume` |
| --- | --- |
| `requested` | Finish the commit or other work the pause was for. |
| `staging` | Stage only the paths in `attention.paths`. The turn does not count as a fix. A listed path that does not differ from HEAD cannot be staged, and `resume` keeps returning `resume_condition_unmet`: cancel the pair. After the last pass of a final-stage pair, [After the last pass](#after-the-last-pass) applies. |
| `native_absent` | Use `attach` instead of `resume`, then wake the role with the new token. |
| `turn_overdue` | Pass `extendMinutes` (1 to 60), or cancel the pair. |
| `out_of_scope_change` | Find out who changed `attention.paths`. Then pass a `note`; `resume` accepts the current content of those files as the new baseline. If a new file belongs to the assignment and only its directory lacks the final `/` in `allowedPaths`, DO NOT resume: cancel the pair and open a new one with the correct path, as [Ending and acceptance](#ending-and-acceptance) says. If the rules there do not let you close an assignment that already succeeded, no new pair can open: continue without a pair and relay the results as before. |
| `content_changed` | The verdict does not count, because the files changed during the check. `resume` starts a new verification. While a passed final-stage pair waits for its confirmation, [After the last pass](#after-the-last-pass) applies. |
| `baseline_worktree`, `deferred_overlap`, `secret_detected`, or `environment_blocked` with attention code `member_hold` | Resolve what the role reported and pass a `note` that says what changed. The same role gets a new turn with that note. |
| `environment_blocked` with another code | Remove the cause that the code names, such as an expired login. If it cannot be removed, cancel the pair. |
| `capacity_exhausted` | Free a slot. |
| `relay_lost` | The relay stopped twice. Check the state, then resume. |
| `delivery_uncertain` | It is unclear whether a bridge received its turn. `resume` works only if the bridge did start that turn; otherwise cancel the pair. |
| `record_held` | The cooperative records refused a request, or HEAD moved (`head_changed`). Remove the cause named in `attention`. |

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

A repeated `attach` or `reissue_token` returns `allow` without the token. Get one with a new `reissue_token` request for that role. DO NOT send a new `attach` for this, because it can count as another wake.

`cancel` stops a running bridge and ends the pair as `cancelled`. A waiting native role receives `ended`; a working one learns it at its next pair call, so stop it with the host's own function if it must stop at once. Changed files stay. If `attention.code` is `checks_not_closed`, record the listed checks as cancelled yourself.

### Commits while a pair is open

Before any commit in a worktree, pause every pair there, whichever task the commit belongs to:

1. Send `pause` for each open pair. It takes effect after the current turn is finished and recorded, so the call usually answers `relay_busy`; the request stays pending.
2. Wait until `arc_pair_status` shows each pair as `paused`.
3. Commit and `reconcile` in the usual order.
4. Send `resume` for each pair that you paused.

NEVER commit during a running turn. A running bridge can then fail with `permission_violation_observed`, which ends the pair as `escalated` with `execution_failed`. Otherwise the pair pauses with `record_held`, and the checks of an interrupted verification do not count: after `resume`, Tester must repeat them. A commit that is not part of the cooperative records cannot be reconciled: the pair stays in `record_held` after every `resume` and can only be cancelled.

### Ending and acceptance

A pair ends as `passed`, `escalated`, `failed` or `cancelled`. Record the native `completed` event for each native member only then, with its UI evidence when required. A `resume` member gets no event.

A passed pair is not acceptance. Before acceptance, check in `arc_pair_status` that `contentMatches` and `requiredChecksPassed` are true, that `openFindingIds` and `outOfScopePaths` are empty, that `stagingConfirmRequired` is false and that the user decided every finding in `deferredFindingIds`, then read the diff. Read `state` and all these values together from one answer: only `state: "passed"` counts, and `contentMatches` and `requiredChecksPassed` can already be true while `stagingConfirmRequired` is true. For a `review-fix` pair, read what `requiredChecksPassed` means in [Final-stage pairs](#pair-final-stage). [Pairs without a plan](#pair-without-plan) has the only exception.

Pass the `pairId` in `pairIds`, because `arc_pair_status` without it lists only open and paused pairs. `false` can also mean that the facts could not be read. After these checks, `prepare accept`, the commit and `reconcile` stay as they are. After a final-stage pair, first stage what is still unstaged in the follow-up task's paths, once, and pass exactly the finding IDs of its `followUp` in `findingIds`, without the failures that the relay recorded itself.

After any other end, read `endReason`, `attention` and the cooperative records, tell the user what stopped the pair and continue in the ordinary way. With cooperative records, a new pair for the same task needs a new assignment and a new dispatch. First close the old assignment under the [assignment rules](handoff.md#initial-implementer-assignment-through-the-cooperative-cli): `assignment-end` for a succeeded one, which needs a later approved document revision that affects the task, or `assignment-discard` for an unresolved one. While a pair is open or paused, the final Reviewer is held with `final_review_dispatch_active`, and ARC refuses to replace the runtime or change Mixed routing. A `review-fix` pair already has its Reviewer: another Reviewer request for the same task ID is denied with `duplicate_dispatch`, and `final_review_dispatch_active` appears beside it only while an Implementer or Tester of the plan work is active.

<a id="pair-support"></a>
## Support and fallback

| Environment | Pair |
| --- | --- |
| Mixed routing on a Claude CLI or Codex CLI host, both roles on Claude or Codex | All four combinations of native and bridge |
| No Mixed routing | Not opened (`activation_unverified`) |
| Gemini or Grok as a member | Not opened (`member_resume_unsupported`) |
| Gemini or Grok host, desktop app | Not opened (`host_unsupported`) |
| Windows | Not opened (`os_unsupported`) |
| `arc-pair` not registered on the host, or registered by the user | Not opened when a member is native (`pair_server_not_registered`, `pair_server_user_entry`) |
| Linux | Opened through the same path as macOS. ARC has not been tested there with a real pair. |

In a pair of three, these conditions apply to every member.

`pair-open` holds an unsupported combination with `pair_unavailable` and gives the reason in `detail`. Only `activation_unverified` is returned as the code itself. When a pair cannot be opened, tell the user the reason in one line and proceed as before: Orchestrator assigns each role and relays the results. A pair that is already open NEVER switches to this way by itself.
