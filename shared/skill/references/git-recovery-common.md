# Preserve state after failure — shared text

This file holds text shared by every platform's git-recovery.md. Each part belongs to the section that links to it and has the same force there.

<a id="branch-collision-and-invalid-names"></a>
## Branch collisions and invalid names

Invalid names, creation/switch failures, lookup errors or unexpected branches require recorded errors/state and stopped handoff. Branch creation without switching is partial completion; report it without automatic deletion or success claims. No branch/checkout fallback. New collision suffixes need approval. Preserve staged/unstaged/untracked changes; blocked switching or unclear ownership waits for Orchestrator.

<a id="handoff-record-write-denial"></a>
## Handoff record write denial

Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

In a worktree session, call `arc_handoff_record_write` with the host `platform`, absolute `cwd`, `slug`, and a nonempty `input.content` string containing the full Markdown record. Use the existing inline fallback when the result requests it.

Prefer the MCP path under [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).

To save an approved plan or spec revision, call `arc_handoff_record_save_revision` with the host `platform`, absolute `cwd`, `slug`, and an `input` object containing `sourcePath`, `contentHash` and `name`. The runtime copies exact bytes to `<git-common-dir>/arc/handoff/<slug>/plan-revisions/<name>` and never overwrites different content. If saving fails, stop and inspect before recording the revision approval. The approval requires the saved copy.

Failed profile reapplication MUST restore replaced bytes/modes. If rollback fails, preserve recovery files/paths; NEVER claim clean state or remove recovery material.
