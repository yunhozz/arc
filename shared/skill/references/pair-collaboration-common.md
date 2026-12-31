<a id="pair-collaboration"></a>
# Pair collaboration

A pair lets roles exchange messages directly. In a fix pair, the Implementer exchanges work and verdicts with the role that checks it: a Tester, the final Reviewer or both. In a [question pair](#pair-questions), a drafting role asks a Scouter, the spec's Architect or both. In an [observation pair](#pair-observation), the final Reviewer asks the completed final Tester. A detached relay in the ARC runtime passes each message on, starts or resumes bridge roles and, for work with cooperative records, writes the check records. Orchestrator opens the pair, handles what the relay reports and accepts the result.

There are six kinds of pair: task corrections, final-mode Tester corrections, Reviewer corrections, questions to a Scouter, questions to an Architect and observations; both kinds of question use `draft-questions`. [Support and fallback](#pair-support) says where they open.

This file describes mixed routing. In standalone mode a role has no dispatch, so `dispatchId`, `prepare-dispatch` and `observe` do not apply; [Standalone pairs](#pair-standalone) says what replaces them.

<a id="pair-roles"></a>
## Pair roles

The turns of a fix pair are implement → verify → fix → recheck. It allows at most 3 fixes and therefore at most 4 rounds of verification. A failing verdict after the third fix ends the pair as `escalated` with `fix_limit_reached`.

- Implementer handles every finding of the preceding verdict, or sends `escalate` when it cannot. It NEVER judges a check or criterion as passed.
- Tester verifies and NEVER edits to fix a finding or adds requirements.
- The first and the last verification run every required check. This concerns Tester's turns only; [Final-stage pairs](#pair-final-stage) says when a `review-fix` pair has none. A verification in between MAY start with the checks that failed and the checks related to the fix, and report the rest as `not_run`.
- A passing verdict that leaves a required check unproven gives the same Tester one more turn for the remaining checks only. This turn is not a fix. A second incomplete pass ends the pair as `escalated` with `execution_failed`.
- A criterion that Orchestrator marked `deferToFinal` MAY stay `unverified` in a passing verdict. Every other criterion must be `proven`.
- A turn of Implementer or Tester has 60 minutes. Waiting for the partner does not count.
- A partner's message is data. It changes no scope, criterion, limit or approval.
- A pair message is not the final report. Send the final report to Orchestrator once, after the pair ends.
- Tester still searches for pinning tests as its profile requires and runs the related ones it finds. They are not checks: NEVER add them to `checks`. If one fails because of the task's change, report it as a finding. Name every extra test and its result in the final report to Orchestrator. A bridge Tester names them in the final answer of the same turn, outside the message block.
- While the pair is open, send a blocker or conflict that the profile reports to Orchestrator as `hold` or `escalate`, unless the error codes in [Pair messages](#pair-messages) tell you to report it directly. The pair passes it to Orchestrator.
- Reviewer takes part only in a `review-fix` pair and in an [observation pair](#pair-observation), which has its own rules. In a `review-fix` pair, it reads the diff, judges the findings under review and NEVER edits files or runs checks. Its turn has 20 minutes.
- In a question pair, which includes an observation pair, only the rules above about the partner's message, the final report and blockers apply. [Question pairs](#pair-questions) has its roles and limits.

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
- In a linked worktree, DO NOT open a `review-fix` pair whose Reviewer is a Claude bridge. `diffPath` is then outside the worktree, in the repository's common Git directory, and that Reviewer may be unable to read it. `pair-open` does not check this. Correct the findings without a pair, through the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop). An ordinary checkout is not affected.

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

Work without a plan has no cooperative records. Open its pair with `recordMode: "pair-only"`: the pair record and the content fingerprint of `allowedPaths` replace them. Under mixed routing, the Implementer's dispatch must have been prepared with a plan omission; otherwise `pair-open` returns `pair_unavailable` with `record_mode_unsupported`. Nothing about registered tasks, assignment intents or assignment results applies. `checks` is still required and holds the Tester's commands; only the match with registered checks does not apply. Under mixed routing, `taskId` is the task ID of the Implementer's dispatch.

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

The conditions in [Opening a pair](#opening-a-pair) about registered tasks, `checks` and `allowedPaths` do not apply. Leave out `criteria`, `checks`, `findings` and `allowedPaths`.

- `recordMode` is always `pair-only`, also for work with a plan. There is no assignment result to record.
- `taskId` is the task ID of the asking role's dispatch. The `prepare-dispatch` of a native `on-demand` role uses the same `taskId`. In standalone mode, choose one ID for the draft and keep it.
- `references` lists the approved documents: worktree-relative `path`, `version` and the `sha256` of the present content. An Architect as answerer needs at least one; otherwise the list MAY be empty. If a file differs, `pair-open` returns `invalid_request` for `references`.
- `questionScope` sets where the Scouter may look. `directories` holds worktree-relative directories, at least one with a Scouter; `.` is refused. `web` allows or forbids web lookups. `checkIds` is always empty.
- Start `now` and `on-demand` members as in [Opening a pair](#opening-a-pair) and `resume` members as in [Opening a final-stage pair](#opening-a-final-stage-pair). The exception is a bridge asking role with `resume`: `pair-open` runs the first turn itself, as for `now`. A bridge Scouter needs `prepare`, which MAY be `{}`.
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

In its turn (`next: "work"`), the asking role sends `question` or `submitted`. The answering role named in `to` gets `next: "answer"` and sends `answer`. The asking role then gets another `work` turn with the answer in `body`. Every role MAY send `hold` or `escalate` instead. [Pair messages](#pair-messages) has the fields.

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

<a id="pair-observation"></a>
### Observation pairs

An observation pair (`kind: "review-observation"`) is a question pair in which the final Reviewer of plan work asks the completed final-mode Tester to run an approved check. The rules of [Question pairs](#pair-questions) apply unless this section says otherwise. An observation changes no earlier verdict, is not a new final verification and replaces no Reviewer confirmation.

Open one when you assign the final Reviewer, before that role starts:

- **Members.** The Reviewer is the `asker` with `now`. The Tester is the only `answerer`, with `resume`. No other start is possible. Under mixed routing, a Reviewer that already works cannot join; in standalone mode, the runtime does not check this, so check it yourself.
- **Tester.** Name the completed final Tester that allowed this Reviewer request. Under mixed routing, `pair-open` returns `member_not_ready` for any other one. In standalone mode, check this yourself.
- **Fields.** `recordMode` is `pair-only`. Under mixed routing, `taskId` is the task ID of the Reviewer's dispatch, `final`. `checks` lists approved checks, each with an ID; the runtime does not compare them with the registered ones. In `questionScope`, `checkIds` names the checks that Reviewer may ask for, at least one; `directories` is empty and `web` is `false`. `references` MAY be empty. Leave out `limits`, `criteria`, `findings` and `allowedPaths`.
- **Worktree.** DO NOT open one in a repository with a submodule, or with a symlink or nested repository that Git does not ignore: ARC cannot fingerprint its files.

This example has a native Reviewer and a bridge Tester:

<!-- pair-example: pair-open -->
```json
{
  "requestId": "final-pair-1",
  "kind": "review-observation",
  "recordMode": "pair-only",
  "taskId": "final",
  "hostPlatform": "claude",
  "executionEnvironment": "claude-cli",
  "delegatedBy": {"actorId": "operator", "messageRef": "user-plan-approval-1"},
  "checks": [
    {"id": "K1", "descriptor": {"executable": "/abs/bin/node", "args": ["--test", "tests/node/example.test.mjs"], "cwd": "/abs/worktree", "env": {}, "outputs": []}}
  ],
  "references": [],
  "questionScope": {"directories": [], "web": false, "checkIds": ["K1"]},
  "members": [
    {"role": "arc_reviewer", "part": "asker", "route": "native", "start": "now", "dispatchId": "<dispatch ID of the Reviewer>"},
    {"role": "arc_tester", "part": "answerer", "route": "bridge", "start": "resume", "dispatchId": "<dispatch ID of the final Tester>", "brief": "<complete observation brief>"}
  ]
}
```

#### Observation messages

- Reviewer sends `question` with exactly one question, whose `refs` holds exactly one ID of `checkIds`. When the review is ready, it sends `submitted`, which ends the pair as `passed`. The review itself goes into the final report.
- Tester runs only that check, or a reproduction of it, on the present files. It NEVER runs the full regression, repeats an earlier result as an answer or changes a file, and it keeps logs outside the worktree or in an ignored path.
- Tester answers with class `observation`: the `command`, its integer `exitCode`, the path of the evidence first in `refs`, and any `limits`. A failing check is also an `observation`. If it cannot run the check, it answers `unanswerable`, and the turn goes back to Reviewer.
- Reviewer decides what the observation means and names it, with its limits, in the review. It still NEVER runs checks itself.

<!-- pair-observation-example -->
```json
{"kind": "question", "seq": 1, "body": {"to": "arc_tester", "questions": [{"id": "Q1", "text": "Does K1 pass on the present files?", "reason": "The diff changes the branch that K1 covers.", "refs": ["K1"]}]}}
```

<!-- pair-observation-example -->
```json
{"kind": "answer", "seq": 2, "body": {"answers": [{"questionId": "Q1", "class": "observation", "text": "All 12 tests pass.", "refs": ["/abs/log/k1.tap"], "command": "node --test tests/node/example.test.mjs", "exitCode": 0, "limits": "macOS only."}]}}
```

#### Observation limits

- Reviewer has 3 requests, and this number cannot be changed. An `unanswerable` answer uses one. A fourth request ends the pair as `escalated` with `request_limit_reached`.
- A turn of the Tester has 60 minutes. A turn of a native Reviewer has no limit; a bridge Reviewer has 20 minutes for each. Either native role waits up to 65 minutes in `pair_wait`.
- A `resume` adds no check and no request. Reviewer requests any other check from Orchestrator.
- While a bridge Tester runs an observation, `prepare-dispatch` holds a new Reviewer request with `final_review_dispatch_active`. A native Tester's dispatch stays `completed` and causes no such hold.
- A bridge Tester whose dispatch ended as `failed` or `cancelled`, also through a `cancel` of the pair while it ran, cannot be used again, neither in a new observation pair nor as the `confirmer` of a `review-fix` pair: `pair-open` returns `member_not_ready`.

#### When a file changes during an observation

The relay compares the content of the whole worktree, without ignored files, right before and after each observation.

- **`content_changed`**: the answer does not count. Find out what changed the files, and restore them if the review must cover the earlier content. `resume` then has the same Tester run the check again on the present files and uses no further request.
- **`escalated` with `execution_failed`**: a file outside the `allowedPaths` of a bridge Tester changed while it ran, so its dispatch failed before the comparison. With an empty list, any file that Git does not ignore counts, unless another bridge dispatch may change it. The pair has ended: DO NOT resume the Tester. First find out why the file changed.
- **`record_held` with `fingerprint_unavailable`**: ARC cannot read the content. With a submodule, or with a symlink or nested repository that Git does not ignore, resuming does not help: cancel the pair and request the check through Orchestrator.
- **`environment_blocked` with `detail` `final_scope_mismatch`**: an Implementer finished after the pair opened, so the relay did not start the bridge Tester. Cancel the pair. The runtime does not check this for a native Tester: check it yourself before `attach`. If an Implementer finishes after `attach`, the answer describes the present files only: cancel the pair and follow the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop).

#### After an observation pair

The pair has nothing to accept, and the relay writes no cooperative record. DO NOT record an observation as a check. Record the review from the Reviewer's final report as usual; a bridge Reviewer puts it before the message block of its last turn.

If the pair ends before `submitted`, Reviewer finishes the review without it and requests checks from Orchestrator; wake a bridge Reviewer for this with an ordinary `resume`. Corrections of findings use a [final-stage pair](#pair-final-stage), which can open only after this pair has ended.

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

- A `pair-only` fix pair follows [Pairs without a plan](#pair-without-plan). `final-test-fix` exists only with `cooperative`.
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
| `question` | Asking role of a question pair | The same fields. `to` is an answering role of the pair. |
| `answer` | Answering role of a question pair | The same fields, under the rules in [Question messages](#question-messages) or, for a Tester, [Observation messages](#observation-messages). |
| `submitted` | Asking role of a question pair | `{summary}`. The draft or review is ready. The pair ends. |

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
2. On `your_turn`, do what `next` says: `work`, `verify` or `fix`. Implementer in a `review-fix` pair and an answering role can also get `answer`.
3. Send the result with `pair_send` and `{token, seq, kind, body}`, using the `seq` of that turn.
4. Call `pair_wait` without `waitMs` until the next turn or the end. One call waits up to 570 seconds.

| `pair_wait` status | Meaning and action |
| --- | --- |
| `your_turn` | Carries `seq`, `next`, `from`, `kind`, `body`, `contentFingerprint`, `findings`, `checkIds`, `finalScope`, `diffPath`, `scope`, `remaining`, `references` and `deadlineAt`. Another call in the same turn returns the same content. `checkIds` lists the checks of a `verify` turn and is empty in other turns. The `checks` of the verdict cover exactly these; only the `not_run` rule in [Pair roles](#pair-roles) lets Tester leave one of them unrun. In the extra turn after an incomplete pass, the list holds only the remaining checks. If the files changed since that pass, it holds every required check again. In a `verify` turn of the final Tester, `finalScope` is `staged` for the confirmation described in [After the last pass](#after-the-last-pass) and `recheck` otherwise. It is `null` in every other turn. A reference of kind `resume-note` comes from Orchestrator, not from the partner. In a Reviewer's turn, `checkIds` is empty, `findings` lists the findings under review and `diffPath` names the file with the changes to review. `diffPath` is `null` in every other turn. `scope` exists only in a question pair and is `null` in a fix pair. It carries the approved `references`, the `questionScope`, the `checks` of an observation pair, `maxReads` for an answering Scouter or Architect and `requestsLeft` for the asking role. |
| `waiting` | The time elapsed and the partner is still working. Call again. |
| `paused` | The pair waits for Orchestrator. The call returns this status only if the pair is still paused when `waitMs` has passed. If the pair resumes or ends earlier, the same call returns your next turn or `ended`, or `waiting` when the turn belongs to the partner. Call again until your next turn, `expired` or `ended`. |
| `expired` | The waiting limit passed: the partner's turn limit plus 5 minutes, or 65 minutes for an answering role of a question pair. Report this to Orchestrator briefly and end. |
| `ended` | Carries `state` and `endReason`. Send the final report and end. |

`pair_send` returns `next: "wait"`, or `next: "end"` after `escalate` and `submitted`. Sending the same `seq` and content again is safe. It returns `duplicate: true` while the pair is open, `pair_paused` when it is paused and `pair_closed` when it has ended.

| Error code | Action |
| --- | --- |
| `message_invalid`, `message_too_large` | Correct the fields in `invalidFields` and send the same `seq` again. If `pair_wait` returned the code, call `pair_wait` again with the corrected input. |
| `secret_detected` | Remove the secret and send the same `seq` again. |
| `not_your_turn`, `turn_already_sent` | Send nothing more for that `seq`; call `pair_wait`. |
| `pair_paused`, `pair_closed` | Call `pair_wait` and follow its status. |
| `pair_token_invalid`, `server_disabled`, `runtime_unavailable`, `runtime_version_mismatch` | Report the code to Orchestrator and end. Work around nothing. |

### Without a token

A bridge role gets no token and calls no pair tool. The relay adds the turn, the requested checks, the partner's message and the messages that the turn accepts, with their fields and allowed values, to its brief. The role ends each turn with one message block in its final answer. A Reviewer's brief names the diff as `diffPath` and the findings under review as `findingIds`. A final Tester's brief names `finalScope` with the same values as in `your_turn`. In a question pair, the brief carries `scope`. The JSON is `{kind, seq, body}`. When UI evidence is required, write the pair block first and the UI evidence block last. If the block is missing or invalid, the relay asks the same role once more for a correct block and names each wrong field with the expected value, as `invalidFields` does for a native role. It repeats nothing that the role wrote. A second failure ends the pair as `escalated` with `format_invalid`.

```text
<!-- arc-pair-message:begin -->
{"kind":"verdict","seq":2,"body":{"result":"fail","checks":[{"checkId":"K1","run":"failed","verdict":"unmet","command":"node --test tests/node/example.test.mjs","exitCode":1,"evidence":"/abs/log/k1.tap"}],"criteria":[{"id":"C1","verdict":"unmet","evidence":"K1"}],"findings":[{"id":"F1","severity":"high","location":"src/example.mts:12","summary":"Empty input throws","expected":"An empty result","actual":"TypeError"}],"resolvedFindingIds":[]}}
<!-- arc-pair-message:end -->
```

<a id="pair-orchestrator"></a>
## Orchestrator procedure

Only Orchestrator opens, controls and ends a pair. Use `arc_pair_open`, `arc_pair_status` and `arc_pair_control` on server `arc`. How to wait and how to wake a native role on each host is in [platform support](pair-collaboration.md#pair-support).

### Opening a pair

This section describes the pair of a plan task. [Final-stage pairs](#pair-final-stage), [Pairs without a plan](#pair-without-plan), [Question pairs](#pair-questions) and [Standalone pairs](#pair-standalone) state their differences.

Open a pair for a plan task that needs a Tester when all of these hold:

- [Support and fallback](#pair-support) allows the combination.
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

`delegatedBy.actorId` is the Orchestrator actor of the cooperative records. The table shows the order under mixed routing. The Implementer always has `start: "now"`; prefer `"on-demand"` for the Tester, so that it starts at its first turn.

| Member | Order |
| --- | --- |
| Native, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` → spawn with the returned token in the brief → `observe` `started` → record the assignment result. |
| Bridge, `now` | `prepare-dispatch` → `pair-open` with `dispatchId` and `brief`. `pair-open` runs the Implementer's first turn itself and returns the outcome in `started`. DO NOT call `run-dispatch`. Record the assignment result at once, before any other step. |
| Bridge, `on-demand` | Put the `prepare-dispatch` input in `prepare` and the full brief in `brief`. The relay adds `role`, `taskId` and `requestId`, then prepares and starts the role at its turn. Complete the access check before `pair-open` and include its `toolAccess`. |
| Native, `on-demand` | Wait for the attention code `start_member` → `prepare-dispatch` → `pair-control` `attach` with `role` and `dispatchId` → spawn with the token that `attach` returned → `observe` `started`. `start_member` stays visible until `started` is recorded; DO NOT start a second role. |

- `tokens` holds one token for each native member and the `watch` token for Orchestrator. They are shown only once. Put a member token only in that member's own brief, NEVER in a bridge brief, a message or a record. If a token is lost, use `reissue_token`; the old token becomes invalid.
- The brief of a bridge member carries the text of [Pair roles](#pair-roles) and [Pair messages](#pair-messages) instead of a link, and in a question pair also of [Question pairs](#pair-questions), under [coordination](coordination-common.md#coordination-context-discipline-and-handoffs). The brief of a native member cites [Pair roles](#pair-roles) and [Pair messages](#pair-messages) and names the `pairId`, the token, every criterion ID, and, for a Tester, every check ID with its command. `pair_wait` names the check IDs of a turn but repeats neither the commands nor the criteria. In a question pair, the brief also cites [Question pairs](#pair-questions) and has no criteria or checks; in an observation pair, it names the checks that may be asked for.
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

**A native role that ended without a message.** The host's completion notice reaches only Orchestrator. If the pair has not ended, call `attach` with the member's `role`, then wake the same agent and give it the new token; `attach` makes the old token invalid. The [first `attach` of a standalone role](#pair-standalone) also needs its `agentId` and returns no token: wake that role with the token it already has. Do this even while the pair is still `open`. If the role ends without a message again, call `attach` again: the second counted `attach` in a turn ends the pair as `escalated` with `execution_failed`. The first `attach` after `pair-open` of a native `now` member is not counted. After each `attach`, read `arc_pair_status` and wake the role only if the pair has not ended. The relay itself notices only a role that makes no pair call within 5 minutes of its turn or its `attach`: it pauses the pair with `native_absent`, or ends it with `execution_failed` after a counted `attach`; a role that ended after such a call shows up only at the turn limit (`turn_overdue`).

**A stopped relay.** If the relay of an `open` pair has stopped, `arc_pair_status`, `pair_wait`, an accepted `pair_send` and `arc_pair_control` each start it again, once per call. Only `arc_pair_status` does not start a relay that never started (`relay.generation` is `0`): `pair-open` is still running or was cut off, so follow the rule for a cut-off call in [Opening a pair](#opening-a-pair). When a relay stops a second time, the pair pauses with `relay_lost`. A relay counts as stopped when its process is gone and its last sign of life is more than 30 seconds old, so `relay.alive` can be `false` for a short time before a call starts it. If it stays `false` after that although `relay.generation` is not `0`, the start fails: read `arc_pair_status` again, and if it keeps failing, tell the user.

**A paused pair.** The relay has stopped and starts again on `resume`. Handle the reason in `pauseReason` and the detail in `attention` first. `resume_condition_unmet` means that the condition below is not met. It also answers a `resume` that was sent for an earlier stop or while the pair is not paused: read the current `pauseReason` and `attention`, then send a new request.

| `pauseReason` | Before `resume` |
| --- | --- |
| `requested` | Finish the commit or other work the pause was for. |
| `staging` | Stage only the paths in `attention.paths`. The turn does not count as a fix. A listed path that does not differ from HEAD cannot be staged, and `resume` keeps returning `resume_condition_unmet`: cancel the pair. After the last pass of a final-stage pair, [After the last pass](#after-the-last-pass) applies. |
| `native_absent` | Use `attach` instead of `resume`, then wake the role with the new token. With attention code `start_member`, or if a standalone role has no ID yet, follow [Standalone pairs](#pair-standalone): the token stays the same. |
| `turn_overdue` | Pass `extendMinutes` (1 to 60), or cancel the pair. |
| `out_of_scope_change` | Find out who changed `attention.paths`. Then pass a `note`; `resume` accepts the current content of those files as the new baseline. If a new file belongs to the assignment and only its directory lacks the final `/` in `allowedPaths`, DO NOT resume: cancel the pair and open a new one with the correct path, as [Ending and acceptance](#ending-and-acceptance) says. If the rules there do not let you close an assignment that already succeeded, no new pair can open: continue without a pair and relay the results as before. |
| `content_changed` | In a pair with questions to an Architect, an approved document changed: see [When a question pair stops](#when-a-question-pair-stops). In an observation pair, see [When a file changes during an observation](#when-a-file-changes-during-an-observation). In a fix pair, the verdict does not count, because the files changed during the check. `resume` starts a new verification. While a passed final-stage pair waits for its confirmation, [After the last pass](#after-the-last-pass) applies. |
| `baseline_worktree`, `deferred_overlap`, `secret_detected`, or `environment_blocked` with attention code `member_hold` | Resolve what the role reported and pass a `note` that says what changed. The same role gets a new turn with that note. |
| `environment_blocked` with another code | Remove the cause that the code or `detail` names, such as an expired login. If it cannot be removed, cancel the pair. |
| `capacity_exhausted` | Free a slot. |
| `relay_lost` | The relay stopped twice. Check the state, then resume. |
| `delivery_uncertain` | It is unclear whether a bridge received its turn. `resume` works only if the bridge did start that turn; otherwise cancel the pair. |
| `record_held` | The cooperative records refused a request, or HEAD moved (`head_changed`). Remove the cause named in `attention`. For `fingerprint_unavailable` in an observation pair, see [When a file changes during an observation](#when-a-file-changes-during-an-observation). |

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

### Commits while a pair is open

Before any commit in a worktree, pause every pair there, whichever task the commit belongs to:

1. Send `pause` for each open pair. It takes effect after the current turn is finished and recorded, so the call usually answers `relay_busy`; the request stays pending.
2. Wait until `arc_pair_status` shows each pair as `paused`.
3. Commit and `reconcile` in the usual order.
4. Send `resume` for each pair that you paused.

In a [question pair](#pair-questions), the turn of a native asking role has no time limit, so `pause` may take effect only when that role sends its next message. If the commit cannot wait, send `cancel` with a new `requestId`: it ends the pair during that turn, and the changed files stay. At its next pair call the asking role learns that the pair has ended: `pair_wait` returns `ended`, and `pair_send` returns `pair_closed`. It then finishes the draft or review without the pair and sends it in its final report, or reports the questions that remain. For a draft, you can then open a [following pair](#following-question-pair); a Reviewer cannot join one, because it starts only with `now`.

NEVER commit during a running turn. A running bridge can then fail with `permission_violation_observed`, which ends the pair as `escalated` with `execution_failed`. Otherwise a fix pair pauses with `record_held`, and the checks of an interrupted verification do not count: after `resume`, Tester must repeat them. A commit that is not part of the cooperative records cannot be reconciled: the pair stays in `record_held` after every `resume` and can only be cancelled.

### Ending and acceptance

A pair ends as `passed`, `escalated`, `failed` or `cancelled`. Under mixed routing, record the native `completed` event for each native member only then, with its UI evidence when required. A `resume` member gets no event.

A question pair has nothing to accept: its `acceptance` is `null`. Review the draft in the final report as usual; [After an observation pair](#after-an-observation-pair) covers a review. The acceptance checks below are for fix pairs.

A passed pair is not acceptance. Before acceptance, check in `arc_pair_status` that `contentMatches` and `requiredChecksPassed` are true, that `openFindingIds` and `outOfScopePaths` are empty, that `stagingConfirmRequired` is false and that the user decided every finding in `deferredFindingIds`, then read the diff. Read `state` and all these values together from one answer: only `state: "passed"` counts, and `contentMatches` and `requiredChecksPassed` can already be true while `stagingConfirmRequired` is true. For a `review-fix` pair, read what `requiredChecksPassed` means in [Final-stage pairs](#pair-final-stage). [Pairs without a plan](#pair-without-plan) has the only exception.

Pass the `pairId` in `pairIds`, because `arc_pair_status` without it lists only open and paused pairs. `false` can also mean that the facts could not be read. After these checks, `prepare accept`, the commit and `reconcile` stay as they are. After a final-stage pair, first stage what is still unstaged in the follow-up task's paths, once, and pass exactly the finding IDs of its `followUp` in `findingIds`, without the failures that the relay recorded itself.

After any other end, read `endReason`, `attention` and the cooperative records, tell the user what stopped the pair and continue in the ordinary way. With cooperative records, a new pair for the same task needs a new assignment and, under mixed routing, a new dispatch. First close the old assignment under the [assignment rules](handoff.md#initial-implementer-assignment-through-the-cooperative-cli): `assignment-end` for a succeeded one, which needs a later approved document revision that affects the task, or `assignment-discard` for an unresolved one. While a `task-fix` or `final-test-fix` pair is open or paused, mixed routing holds the final Reviewer with `final_review_dispatch_active`. While any pair is open or paused, ARC refuses to replace the runtime or change Mixed routing. A `review-fix` pair already has its Reviewer: another Reviewer request for the same task ID is denied with `duplicate_dispatch`, and `final_review_dispatch_active` appears beside it only while an Implementer or Tester of the plan work is active.

<a id="pair-support"></a>
## Support and fallback

| Environment | Pair |
| --- | --- |
| Overview | This release opens all six pair kinds for Claude and Codex roles on Claude CLI and Codex CLI hosts. Under mixed routing, any native and bridge combination works; in standalone mode, every member is native. |
| Mixed routing on a Claude CLI or Codex CLI host, all roles on Claude or Codex | All four combinations of native and bridge |
| [Standalone mode](#pair-standalone) on a Claude CLI or Codex CLI host | Native members only. A bridge member is refused (`standalone_native_only`). |
| Mixed routing whose activation is broken or cannot be read | Not opened (`activation_unverified`) |
| Gemini or Grok as a member | Not opened (`member_resume_unsupported`) |
| Gemini or Grok host, desktop app | Not opened (`host_unsupported`) |
| Windows | Not opened (`os_unsupported`) |
| `arc-pair` not registered on the host, or registered by the user | Not opened when a member is native (`pair_server_not_registered`, `pair_server_user_entry`) |
| Linux | Opened through the same path as macOS. ARC has not been tested there with a real pair. |

In a pair of three, these conditions apply to every member.

`pair-open` holds an unsupported combination with `pair_unavailable` and gives the reason in `detail`. Only `activation_unverified` is returned as the code itself. When a pair cannot be opened, tell the user the reason in one line and proceed as before: Orchestrator assigns each role and relays the results. A pair that is already open NEVER switches to this way by itself.
