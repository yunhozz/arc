# Other platforms

Read when: the host or a role uses Gemini or Grok.

### Host rules for Gemini and Grok

For the shared probe rule, see [Shared host rules](coordination-dispatch-common.md#coordination-shared-host-rules).

**Gemini**

- Approval: Hold the host pending live host measurement (GG2). The registry lists `gemini` and `gemini-cli`, but `compositeHost` is off.
- Target home probe: See the shared probe rule below. The capability hold applies before the probe.
- Desktop: No Desktop value.

**Grok**

GK2 is `approval`.

- On a Grok host start the session with `grok --permission-mode default` (ask), keep the platform-default sandbox off, and ask the user for approval each time any runtime command (`routing-status`, `prepare-dispatch`, `run-dispatch`, `observe`, `resume`, `cancel`, `cleanup-dispatches`) runs; NEVER use auto-review, `/auto`, `bypassPermissions`, `--always-approve` or `--yolo`, and DO NOT choose `Always allow`, which saves `permission_mode = "always-approve"` to the Grok config. Spawn with `spawn_subagent` only roles whose route is `native`; Grok can also list Claude `arc-routing-*` profiles, which remain bridge roles. The runtime does not check this approval; asking for it is an Orchestrator obligation. A denied write (for example by a host sandbox) is `host_sandbox_blocked`; ARC does not detect whether the host sandbox is on.
- Target home probe: See the shared probe rule below.
- Desktop: No Desktop value.

### Bridge target rules for Gemini and Grok

**Gemini**

- Writing roles: Gemini bridge `arc_implementer` and `arc_tester` are held as `permission_scope_unverified` while GG1 is `fail`. Scouter, Architect, Planner and Reviewer remain supported.
- Permission claim: The worktree snapshot covers only Git-visible worktree changes.
- Delegation: The dispatch record reports `unverifiedContracts.delegation` as `undetectable`.
- Execution confirmation: Check the stream session ID against the recorded ID, the observed model and the terminal result. Effort stays `unverified`.

**Grok**

- Writing roles: Grok bridge `arc_implementer` and `arc_tester` use a per-dispatch sandbox profile and require a verified `ProfileApplied` event after execution (GK1), with read-role behavior unchanged. Writing roles are held as `permission_scope_unverified` if GK1 is anything other than `pass`.
- Grok records `ProfileApplied` itself in a file the child can write. If a Grok version neither applies the profile nor emits the event, a single forged candidate is indistinguishable from a genuine one. A forgery alongside a genuine event fails the two-candidate check.
- On cancellation, the events check adds no `permission_scope_mismatch` if a valid events file has no matching `ProfileApplied` candidate or the file was absent both before and after execution. Other reasons still apply.
- Permission claim: The worktree snapshot covers only Git-visible worktree changes.
- Delegation: The dispatch record reports `unverifiedContracts.delegation` as `undetectable`.
- Execution confirmation: Check the stream session ID against the recorded ID, the observed model and the terminal result. Effort stays `unverified`.
