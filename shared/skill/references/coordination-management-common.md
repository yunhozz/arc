# Management tools

Read when: a management or observation tool is about to be used.

<a id="coordination-management-and-observation-tools"></a>
### Management and observation tools

Four more tools on server `arc` read or change the installation instead of running a workflow command. Each takes the host `platform` and the absolute `cwd`.

| Tool | Effect | `input` |
| --- | --- | --- |
| `arc_system_status` | Read-only | optional `{checkUpdate?: boolean}`. Returns the server state with `recentErrors`, `observeWaitLimitMs` per platform, the shared runtime core state, the installation and platform state, `management.lock`, and `update`. |
| `arc_watch_events` | Read-only | optional `{platforms?, tail?, since?, verbose?}`. Returns a snapshot of recent session events for the scope of `cwd`. |
| `arc_configure_preview` | Read-only | `{mode: "reapply"}` or `{mode: "apply", hosts, roles?, settings?}`. Returns the changes, `confirmations`, `warnings` and a `fingerprint`. |
| `arc_configure_apply` | Changes the installation | the `arc_configure_preview` input plus its `fingerprint`. |

- Call `arc_configure_apply` only when the user explicitly asks for the change and after you have checked the preview from `arc_configure_preview`. Show the preview, including every confirmation, to the user first.
- If a timeout or disconnect occurs, DO NOT resend `arc_configure_apply`; check `management.lock` in `arc_system_status` and the installation state, then follow Stop-and-inspect.
- These tools have no CLI fallback: when one fails, ask the user to run `arc` (Status or Configure) or `arc watch` directly. This covers every server error these tools return (for example `server_disabled`, `platform_not_configured`, `management_unavailable`, `management_threw` and `runtime_version_mismatch`); none of them is retried through the CLI.
- A denial is not an error. `management_busy` means another management operation holds `~/.arc/management.lock`: tell the user and DO NOT retry automatically. `configure_fingerprint_mismatch` means the state changed since the preview: request a new preview and show it to the user. `configure_input_invalid` and, for `arc_system_status` and `arc_watch_events`, `invalid_request` mean the input must be corrected.
- Read a management lock by its shape. A readable lock is `{schema, pid, holder, operation, startedAt, stale}`; an empty or unparsable lock file is `{corrupt: true, path, stale}`, where `pid` and `holder` are unknown. `stale` is true when the holder process no longer exists or, for a corrupt file, when the file is at least 5 seconds old; the next management operation reclaims a stale lock. In a `management_busy` denial, `lock` may omit `stale` (treat it as unknown) and may be `null` when the lock was released right after the denial or `~/.arc/management.lock` is not a regular file. Report the holder, or the path when the holder is unknown, to the user; DO NOT delete the lock file yourself.
- To find the `observe` wait limit, call `arc_system_status` and read `observeWaitLimitMs` for the host platform.
- `server.recentErrors` in `arc_system_status` lists up to 20 failed calls since the server started, newest first, as `{at, tool, platform, kind}`. Restarting the server clears the list. Denials and holds are not recorded.
- Set `checkUpdate: true` only when the user asks about a new ARC version: it queries npm for up to 10 seconds. Otherwise `update` is `null`. `update.state` is `available`, `current` or `unknown`; when it is `unknown`, report `reason`. To upgrade, ask the user to run `arc` → Status → Upgrade.
- These tools are not available on Grok.

**Residual risks**

- Replacing the runtime core takes two directory renames, and between them `~/.arc/runtime` is briefly absent; a CLI started in that window fails with `ERR_MODULE_NOT_FOUND`, so follow Stop-and-inspect. A process that is already running keeps the modules it loaded.
- ARC refuses to replace the core while a dispatch lease is not terminal (`ARC_RUNTIME_CORE_BUSY`). A dispatch that starts right after the lease check can still race with a core replacement, because the role-routing lock is not held.
- The management tools load their code from the ARC package copy in `~/.arc/mcp/server`, so a cleared package cache or a separately updated or removed npm package does not affect them. If the package at the `packageRoot` recorded in `~/.arc/mcp/config.json` is missing or its version differs from the running server, the four management tools return `management_unavailable`; the runtime tools use only the shared core and are not affected. Ask the user to apply Configure in `arc`, which replaces the copy and restarts the server.
