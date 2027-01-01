# Question pair reference

Read when: the pair is `draft-questions` or `review-observation`.

<a id="pair-questions"></a>
## Question pairs

A question pair (`kind: "draft-questions"`) lets a drafting role ask other roles while it drafts. Questions and answers alternate until the asking role sends `submitted`, which ends the pair as `passed`. No member changes a file, and there are no fixes, checks or verdicts.

Open one when you assign a design response, a spec draft or a plan draft that may need such questions:

| Draft | Asking role (`asker`) | Answering roles (`answerer`) |
| --- | --- | --- |
| Design response or spec | `arc_architect`, `now` or `resume` | `arc_scouter`, `on-demand` |
| Plan | `arc_planner`, `now` or `resume` | `arc_scouter`, `on-demand`; the spec's `arc_architect`, `resume`; or both |

- Ask the Scouter only for broad lookups and work beyond your own budget. Ask the Architect only about the approved document: give its location, the question and the reason, never plan text.
- The Architect answers for a plan from an approved spec or `Planned` design. DO NOT add it for `Scoped`.
- The Scouter answers with facts and their sources. When the pair has a Scouter, a lookup request to the Scouter is the pair's `question`, also where a role's instructions say to return it to Orchestrator. The Architect reads the approved documents again before each answer, answers only and drafts nothing.
- The asking role sends the draft to Orchestrator in its final report, NEVER in a message. A bridge asking role puts it before the message block in the final answer of the turn that sends `submitted`; read it from the `resultPath` of its dispatch.

### Opening a question pair

The conditions in [Opening a pair](pair-procedure-common.md#opening-a-pair) about registered tasks, `checks` and `allowedPaths` do not apply. Leave out `criteria`, `checks`, `findings` and `allowedPaths`.

- `recordMode` is always `pair-only`, also for work with a plan. There is no assignment result to record.
- `taskId` is the task ID of the asking role's dispatch. The `prepare-dispatch` of a native `on-demand` role uses the same `taskId`. In standalone mode, choose one ID for the draft and keep it.
- `references` lists the approved documents: worktree-relative `path`, `version` and the `sha256` of the present content. An Architect as answerer needs at least one; otherwise the list MAY be empty. If a file differs, `pair-open` returns `invalid_request` for `references`.
- `questionScope` sets where the Scouter may look. `directories` holds worktree-relative directories, at least one with a Scouter; `.` is refused. `web` allows or forbids web lookups. `checkIds` is always empty.
- Start `now` and `on-demand` members as in [Opening a pair](pair-procedure-common.md#opening-a-pair) and `resume` members as in [Opening a final-stage pair](pair-final-stage-common.md#opening-a-final-stage-pair). The exception is a bridge asking role with `resume`: `pair-open` runs the first turn itself, as for `now`. A bridge Scouter needs `prepare`, which MAY be `{}`.
- A bridge member cannot read the worktree while a native Implementer works there: `pair-open` returns `worktree_busy`. A native Implementer outside a pair counts in every worktree of the repository.
- The pair needs one slot for the asking role. Keep one more free for each native answering role, or for a running bridge. `attach` does not check for a free slot, so check the ledger yourself after `wake_member`, before `attach`. [Limits](limits.md#counting-and-reservations) has the counting rules.

This example has a native Planner and two bridge answerers:

<!-- pair-example: pair-open -->
```json
{
  "requestId": "plan-1-pair-1",
  "kind": "draft-questions",
  "recordMode": "pair-only",
  "taskId": "plan-1",
  "hostPlatform": "claude",
  "executionEnvironment": "claude-cli",
  "delegatedBy": {"actorId": "operator", "messageRef": "user-spec-approval-1"},
  "references": [{"path": "docs/specs/example-design.md", "version": 2, "sha256": "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"}],
  "questionScope": {"directories": ["src/", "tests/"], "web": false, "checkIds": []},
  "limits": {"maxRequests": 3, "maxReads": 30},
  "members": [
    {"role": "arc_planner", "part": "asker", "route": "native", "start": "now", "dispatchId": "<dispatch ID of the Planner>"},
    {"role": "arc_scouter", "part": "answerer", "route": "bridge", "start": "on-demand", "prepare": {}, "brief": "<complete Scouter brief>"},
    {"role": "arc_architect", "part": "answerer", "route": "bridge", "start": "resume", "dispatchId": "<dispatch ID of the Architect>", "brief": "<complete answer brief>"}
  ]
}
```

### Question limits

| Limit | Value |
| --- | --- |
| Requests | Counted for each answering role. Scouter: 3, or `limits.maxRequests` (1 to 10). Architect: always 3. |
| One request | One `question` message with 1 to 3 questions to one role. Answers, `hold` and `escalate` do not count. |
| Reads for one answer | Scouter: about 30, or `limits.maxReads` (1 to 200). Architect: about 10. The role keeps to this itself; the runtime does not count reads. |
| Turn of an answering role | 20 minutes. Afterwards a native role pauses the pair with `turn_overdue`, and a bridge role ends it as `escalated` with `turn_timeout`. |
| Turn of the asking role | Native: no limit, and `deadlineAt` is `null`. Bridge: 20 minutes, then `turn_timeout`. |
| Waiting in `pair_wait` | A native asking role waits up to 25 minutes for an answer, a native answering role up to 65 minutes for a question. |

- A request beyond the limit ends the pair as `escalated` with `request_limit_reached`. The asking role reads what is left in `scope.requestsLeft`, Orchestrator in `requestsLeft` of `arc_pair_status`.
- A native answering role whose 65 minutes have passed gets `expired`, reports briefly and ends. The pair stays open and still counts its slot. The next question to that role raises `wake_member`: call `attach` and wake the same agent with the new token. This `attach` is not counted, and a new wait starts.
- `resume` takes only a `note` and, after `turn_overdue`, `extendMinutes`. It changes no request or read limit, no document and no scope. For that, end the pair and open a [following pair](#following-question-pair).

### Question messages

In its turn (`next: "work"`), the asking role sends `question` or `submitted`. The answering role named in `to` gets `next: "answer"` and sends `answer`. The asking role then gets another `work` turn with the answer in `body`. Every role MAY send `hold` or `escalate` instead. [Pair messages](pair-collaboration-common.md#pair-messages) has the fields.

- `text` and `reason` of a question have at most 2000 characters each, as has the `summary` of `submitted`. A question to the Architect needs at least one entry in `refs`.
- An answer covers every question of the request. Each has one `class`:

| `class` | Sent by | `refs` | Effect |
| --- | --- | --- | --- |
| `fact` | Scouter | At least one source | The asking role uses it and names the source. |
| `cited` | Architect | At least one `file:line` | The asking role follows it and cites the location. |
| `ambiguous` | Architect | At least one `file:line` | The asking role records an author judgment. |
| `needs_change` | Architect | Optional | The pair ends as `escalated` with `needs_change`. |
| `conflict` | Architect | At least two, one for each side | The pair ends as `escalated` with `criteria_conflict`. |
| `unanswerable` | Both | Optional | The asking role gets the turn back. |

An `ambiguous` answer becomes an author judgment marked "Architect confirmed". `needs_change` and `conflict` end the pair and go to Orchestrator. `unanswerable` returns to the asking role, which decides or escalates.

<!-- pair-question-example -->
```json
{"kind": "question", "seq": 1, "body": {"to": "arc_scouter", "questions": [{"id": "Q1", "text": "Which modules read the lease file?", "reason": "The plan must list every reader.", "refs": []}]}}
```

<!-- pair-question-example -->
```json
{"kind": "answer", "seq": 2, "body": {"answers": [{"questionId": "Q1", "class": "fact", "text": "Two modules read it.", "refs": ["src/store.mts:40", "src/status.mts:18"], "command": null, "exitCode": null, "limits": "Searched src/ only."}]}}
```

<!-- pair-question-example -->
```json
{"kind": "answer", "seq": 4, "body": {"answers": [{"questionId": "Q2", "class": "ambiguous", "text": "Section 4.2 allows both orders; the first one matches its example.", "refs": ["docs/specs/example-design.md:120"], "command": null, "exitCode": null, "limits": null}]}}
```

<!-- pair-question-example -->
```json
{"kind": "submitted", "seq": 5, "body": {"summary": "The plan draft is complete: 4 tasks, no open decision."}}
```

### When a question pair stops

- **An approved document changed** (`content_changed` with `detail` `reference_changed:<path>`): the Architect did not get the question. Restore the approved content and resume; until then `resume` returns `resume_condition_unmet`. If the new content is approved, cancel the pair and open a following pair with the new `references`.
- **A native Implementer works in the worktree** (`environment_blocked` with `detail` `worktree_busy`): a bridge member was not started. Wait until that Implementer has finished and any pair with it has ended, then resume. An earlier `resume` pauses the pair again.
- **The wake of the Architect failed** (`environment_blocked` with the code of the refused resume in `detail`, or `native_absent`): If the Architect cannot be woken, do not create another one. Cancel the pair, answer the recorded question through Orchestrator, and open a new pair without the Architect using `previousPairId`. If no Scouter is needed either, continue with the asking role without a pair.
- **`needs_change` or `conflict`**: decide it under the [spec and plan approvals](planning.md#architectural-combined-approval) before the drafting continues.

The messages of a pair are in `~/.arc/pairs/<pairId>/messages/<seq>.json`. Read the recorded question or the last answer there, and NEVER change these files. The asking role learns only `ended` from an answer that ends the pair, so pass the decision on to it.

<a id="following-question-pair"></a>
### Following question pair

Open another question pair when the same draft continues after a pair ended. Use a new `requestId`, the same `workflow` and `taskId`, and the ID of the last question pair in `previousPairId`; that pair must have ended, otherwise `pair-open` returns `invalid_request`. The asking role joins with `start: "resume"` once it has ended, which under mixed routing means that its dispatch is `completed`.

The requests of the earlier pairs keep counting, also the one that exceeded the limit. To allow more questions to the Scouter, set `limits.maxRequests` above that number. The three requests to the Architect cannot be raised.
