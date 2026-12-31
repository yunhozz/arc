# Final-stage pair reference

Read when: the pair is `final-test-fix` or `review-fix`.

<a id="pair-final-stage"></a>
## Final-stage pairs

Two kinds of pair correct the final findings of plan work:

| `kind` | Findings | Members (`role`, `part`, `start`) | Turns |
| --- | --- | --- | --- |
| `final-test-fix` | New failures from the final-mode Tester | Implementer `fixer` `now`; a fresh final-mode Tester `judge` `on-demand` | fix → recheck. The same Tester does every recheck of the pair. |
| `review-fix` | Final Reviewer findings: `critical`, `high`, and the `medium` and `low` ones that the user chose to fix | Implementer `fixer` `now`; the same Reviewer `judge` `resume`; the completed final-mode Tester `confirmer` `resume` | fix → review. The Tester works only when a changed file set must be confirmed after staging. |

These rules differ from [Pair roles](pair-collaboration-common.md#pair-roles):

- The first turn is already a fix. A pair allows 3 fixes in total, so a failing verdict on the third fix ends it with `fix_limit_reached`.
- `deferToFinal` has no effect. A pass needs every criterion `proven`, also from Reviewer, so list only criteria that each verifying member can prove.
- In a `review-fix` pair with cooperative records, the commands in `checks` run only in the confirmation after staging. Without it, `requiredChecksPassed` follows from the Reviewer's pass at the current content and does not mean that `checks` ran: NEVER report them as run.
- Reviewer MAY send up to 3 `question` messages. An answer is not a fix. A fourth question ends the pair as `escalated` with `request_limit_reached`.

### Opening a final-stage pair

The conditions in [Opening a pair](pair-procedure-common.md#opening-a-pair) apply with these differences:

- First record the failed check or review, open its findings and register one follow-up task under the [verification lifecycle](verification.md#verification-lifecycle-in-the-cooperative-cli). Have only one pending follow-up task at a time.
- `taskId` is the follow-up task. `findings` lists exactly the finding IDs of its `followUp`, all with the same origin, and no other final finding is open. Otherwise `pair-open` returns `records_required` with the cause in `detail`.
- A follow-up task has no registered checks. Put the recheck commands of a `final-test-fix` pair, or the confirmation commands of a `review-fix` pair, in `checks`.
- `findings` holds only IDs and severities. Describe every finding under the same ID in each member's brief.
- A `resume` member needs the `dispatchId` of its completed dispatch. A bridge member also needs its saved session and an unchanged routing revision. Otherwise `pair-open` returns `member_not_ready`.
- In a linked worktree, `diffPath` is outside the worktree, in the repository's common Git directory. ARC opens only that review folder, read-only, to a Claude bridge Reviewer. When the path of that folder contains `[`, `]`, `{`, `}`, `*` or `?`, ARC cannot open it: DO NOT open a `review-fix` pair with a Claude bridge Reviewer there. `pair-open` does not check this. For plan work, correct the findings through the [final plan Reviewer correction loop](verification.md#final-plan-reviewer-correction-loop). For work without a plan, relay Implementer → task Tester → the same Reviewer yourself and put the diff in the Reviewer's brief.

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
| Final Tester, native, `on-demand` | As in [Opening a pair](pair-procedure-common.md#opening-a-pair). Give it `prepare` with `taskId: "final"`, `mode: "final"`, `finalScope: "recheck"`, `allowedPaths: []` and `uiSurfaces: ["none"]`. If it needs UI skills or tool access, leave `prepare` out and send `prepare-dispatch` with its own values only after `start_member`. |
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
