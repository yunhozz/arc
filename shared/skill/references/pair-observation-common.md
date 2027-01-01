# Observation pair reference

Read when: the pair is `review-observation`.

<a id="pair-observation"></a>
### Observation pairs

An observation pair (`kind: "review-observation"`) is a question pair in which the final Reviewer of plan work asks the completed final-mode Tester to run an approved check. The rules of [Question pairs](pair-questions-common.md#pair-questions) apply unless this section says otherwise. An observation changes no earlier verdict, is not a new final verification and replaces no Reviewer confirmation.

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

If the pair ends before `submitted`, Reviewer finishes the review without it and requests checks from Orchestrator; wake a bridge Reviewer for this with an ordinary `resume`. Corrections of findings use a [final-stage pair](pair-final-stage-common.md#pair-final-stage), which can open only after this pair has ended.
