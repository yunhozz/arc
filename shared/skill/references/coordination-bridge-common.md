# Bridge roles

Read when: any role runs as a bridge.

<a id="coordination-bridge-target-rules"></a>
### Bridge target rules

- Bridge prepare, run and resume hold `permission_scope_unverified` when `allowedPaths` cover `.`, `.git`, `.claude`, `.claude/settings*.json`, `.codex` or `.codex/config.toml`; any change to `.git` config, hooks or info (except `info/refs`, which `git update-server-info` may rewrite after a fetch or gc; that change alone is recorded under `tolerated.control`), `.claude/settings*.json` or `.codex/config.toml` fails the dispatch as `permission_violation_observed` regardless of role and `allowedPaths`, and Grok writing roles also fail on changes to the security keys of the Grok home `config.toml` or to its `sandbox.toml`.
- All bridge children: Apply the shared child guard in [Shared dispatch rules](coordination.md#coordination-shared-dispatch-rules). The guard denies routing commands only; native delegation inside a child follows each platform's Delegation item below.

**Claude**

- Writing roles: Claude bridge `arc_implementer` and `arc_tester` run with recorded sandbox settings on every host and are held as `permission_scope_unverified` when an injected G1 fails or settings are missing (G1). Claude Implementer/Tester bridges also deny writes under `.git` (permission rules and sandbox `denyWrite`), and are held as `permission_scope_unverified` when the worktree `.claude/settings.json` or `.claude/settings.local.json` would widen their scope (additional directories, allow rules for tools outside the safe list (Bash, Read, Grep, Glob, WebFetch, WebSearch), hooks, sandbox or defaultMode).
- Permission claim: Compare the `init` event with the expected tools and permission mode. If `init` is missing, the `permissions` claim is `unverified`. If the tools or permission mode differ, the claim is `unverified` and the reason is `permission_scope_mismatch`.
- Delegation: Role instructions forbid re-delegation. Claude children expose no Task tool.
- Execution confirmation: Check the stream session identity and model, transcript effort, and the observed terminal result.

**Codex**

- Gate: G4 applies to every Codex bridge role. G4 `pass` permits dispatch; a failed G4 holds as `permission_scope_unverified`.
- Writing roles: Codex `workspace-write` may reach beyond the worktree (G5): writes outside the worktree are outside post-run detection. A child that can write the anchor home's `arc-role-dispatch` directory can also forge worktree records, so its out-of-scope paths can be recorded under `tolerated.attributed` instead of failing the dispatch.
- Permission claim: For a Codex bridge the `permissions` claim is at most `operator-attested` and notes `user-config-mcp-not-controlled`, because the child loads the user's Codex configuration (for example MCP servers), which ARC does not control; its `supportStatus` is therefore never `verified`.
- Delegation: Codex rollout checks apply. The re-delegation of a Codex child is not blocked, and a spawn found afterwards in its rollout fails the dispatch as `delegation_observed` (G3).
- Execution confirmation: Check the rollout for model, effort, sandbox mode and approval policy, and check the observed terminal result.

For Gemini and Grok, see [other platforms](coordination-other-platforms-common.md).

**All platforms**

- Snapshot attribution: A bridge dispatch compares Git-visible snapshots of its workspace taken before and after its run. A changed path outside the dispatch's own `allowedPaths` is excluded from that comparison only when it lies within the `allowedPaths` of another bridge `arc_implementer` or `arc_tester` dispatch in the same worktree whose run overlapped, and the runtime records each excluded path with the owning dispatch IDs under `tolerated.attributed`. Any other change in that worktree during the run, including one made by a native role or by Orchestrator, is attributed to the dispatch and fails it as `permission_violation_observed`; HEAD, branch, ref and control-file changes are judged without this exclusion. Bridge dispatches that share one worktree MAY run concurrently when their `allowedPaths` do not overlap, and an empty `allowedPaths` overlaps nothing; run and resume hold `allowed_paths_overlap` while a bridge dispatch in that worktree whose state is `starting`, `running` or `unknown` has overlapping `allowedPaths`, so overlapping dispatches run one at a time. While a native Implementer or Orchestrator writes in a worktree, no bridge dispatch uses that worktree as its workspace. While a bridge dispatch whose workspace is a worktree is `starting`, `running` or `unknown`, Orchestrator makes no commit, branch move or other ref change in that worktree. This applies to every bridge role, including a Tester with empty `allowedPaths` and read-only roles: each dispatch compares `git status` snapshots of its worktree taken before and after its run, and a commit removes the committed paths from that listing, so the running dispatch can record them as its own change and fail as `permission_violation_observed`. Accepting a branch fast-forward does not prevent this. Use the [bridge commit window](#bridge-commit-window). Dispatches whose workspace is a different checkout, such as the base worktree, MAY run in parallel. Orchestrator also stages nothing in a worktree that a bridge dispatch is using: a changed `git status` code counts as a dispatch change.

<a id="bridge-commit-window"></a>
#### Bridge commit window

Use this before recording a verified task's progress while a bridge dispatch whose workspace is the same worktree is `starting`, `running` or `unknown`.

1. Prepare, start or resume no dispatch, of any role, whose workspace is that worktree.
2. Wait until every running dispatch there is terminal. Resolve `unknown` first; make no commit before it is resolved.
3. One task at a time, record, stage, accept and commit only that task's paths, and verify SHA, content and HEAD after each commit under [commit](commit-common.md#shared-checkout-coordination).
4. Reassess readiness and resume dispatching, including tasks these commits released.

A dispatch whose workspace is a different checkout is unaffected. Without a starting, running or unknown bridge dispatch in the worktree, commit right after acceptance.

Before any commit in a worktree with an open pair, pause every pair there with arc_pair_control, wait until each is paused, commit, then resume.
