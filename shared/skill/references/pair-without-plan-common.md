# Reference for pairs without a plan

Read when: the pair is for work without a plan.

<a id="pair-without-plan"></a>
## Pairs without a plan

Work without a plan has no cooperative records. Open its pair with `recordMode: "pair-only"`: the pair record and the content fingerprint of `allowedPaths` replace them. Under mixed routing, the Implementer's dispatch must have been prepared with a plan omission; otherwise `pair-open` returns `pair_unavailable` with `record_mode_unsupported`. Nothing about registered tasks, assignment intents or assignment results applies. `checks` is still required and holds the Tester's commands; only the match with registered checks does not apply. Under mixed routing, `taskId` is the task ID of the Implementer's dispatch.

| `kind` | Members | Turns |
| --- | --- | --- |
| `task-fix` | As with a plan | As with a plan |
| `review-fix` | Implementer `fixer` `now`; task Tester `chain` `on-demand` or `resume`; the same Reviewer `judge` `resume` | Implementer → Tester → Reviewer |

- An `on-demand` Tester uses `mode: "task"`. A `resume` Tester is the completed Tester of the same task. For a `review-fix` pair, the changes to [Pair roles](pair-collaboration-common.md#pair-roles), the start orders, the `resume` conditions, the finding descriptions in the briefs and the rules for new findings are those of [Final-stage pairs](pair-final-stage-common.md#pair-final-stage). The linked worktree condition of [Final-stage pairs](pair-final-stage-common.md#pair-final-stage) also applies, with its procedure for work without a plan.
- A failing verdict from Tester or Reviewer goes back to Implementer. Both use the same limit of 3 fixes.
- Mark a finding `verifyVia: "direct"` at opening only when its fix changes no behavior. A turn that fixes only such findings goes straight to Reviewer. Every other fix goes through Tester, and so does every fix after a Tester failure.
- After a Tester failure, `openFindingIds` lists only the Tester's findings although the review findings are still unconfirmed. Only `state: "passed"` settles them.
- There is no confirmation after staging, and `stagingConfirmRequired` stays `false`.

The runtime does not block acceptance or a commit of this work. Orchestrator itself makes the checks in [Ending and acceptance](pair-procedure-common.md#ending-and-acceptance) and confirms with read-only Git commands that HEAD, the changed files and the diff are the expected ones. When the last fix skipped Tester, `requiredChecksPassed` is `false`, because no check ran at that content. Only then decide without it, from the Reviewer's pass, `contentMatches`, the other values and the Git check.
