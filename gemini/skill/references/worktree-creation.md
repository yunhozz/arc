<a id="gemini-managed-worktree-creation"></a>
# Gemini managed worktree creation

Follow the common [managed worktree contract](handoff-worktree.md) only after explicit user selection and verified preparation scope. Preserve the approved source/base, branch candidate, absent destination, unrelated changes and transfer evidence.

Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

In a worktree session, call `arc_handoff_record_write` with the host `platform`, absolute `cwd`, `slug`, and a nonempty `input.content` string containing the full Markdown record. Use the existing inline fallback when the result requests it. Use `arc_handoff_record_save_revision` with `input.sourcePath`, `input.contentHash`, and `input.name` to save an approved document revision.

Gemini native attachment has not been verified. DO NOT substitute Claude EnterWorktree, invent an attachment call or treat Git registration as attachment evidence. Hold managed worktree creation until Orchestrator has an approved, verified attachment method. The current checkout remains available only after explicit target selection.

On failure or partial completion, stop dependent work, preserve actual state and return paths, branch/HEAD, registration, completed steps and required resolution. NEVER retry with a different name, remove a worktree, change permissions or bypass the sandbox.
