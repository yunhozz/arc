# Subagent limits — shared text

This file holds text shared by every platform's limits.md. Each part belongs to the section that links to it and has the same force there.

<a id="subagent-limits"></a>
# Subagent limits

Before the first creation, Orchestrator reads this reference and the adjacent `../limits.toml` (installed at `skills/arc/limits.toml`). Require `version = 2` and a positive safe-integer `max_concurrent_subagents`; a `version = 1` file with exactly `max_total_subagents` and `max_concurrent_subagents` is also valid, and its `max_total_subagents` is ignored. The installation default is `5`. Total creation is unlimited. Missing, malformed or unreadable policy blocks creation. Report it without assuming defaults. Freeze settings for one ARC session/tree; reinstalling affects new sessions.

<a id="counting-and-reservations"></a>
## Counting and reservations

- Track instance IDs, parent IDs, pending reservations, creation outcomes and active/completed state in the session ledger. Exclude Orchestrator, but count every active descendant, including nested/non-ARC agents.
- A follow-up or resume using the same instance needs no new reservation; fresh instances, new-instance retries and replacements each need a concurrency reservation.
- Waiting, blocked, running and resumable idle instances consume concurrency until completion or termination is confirmed. Obey lower actual runtime capacity, including native retention of completed instances. ARC counts do not prove free native slots. An open or paused fix pair holds two slots, or one slot when both members are bridges, even between turns. Count each dispatch once. In a question pair, a native answerer uses one slot while it is awake and a bridge answerer only while it runs.

Follow-up questions sent to the same instance need neither a new reservation nor a new lease. The existing bridge `resume` capacity check still applies.

Reserve the full proposed parallel batch before dispatch so that `active + pending reservations + proposed <= max_concurrent_subagents`, within actual available runtime capacity.

Reserve before each call. Confirmed creation becomes a created/active ID. Release only when failure proves no instance was created. Uncertain results retain capacity until reconciled; NEVER retry blindly. Serialize batches that do not fit. No role has reserved slots.

<a id="continuation-and-exhaustion"></a>
## Continuation and exhaustion

Preserve the ledger across continuation, resume and compaction, and reconcile actual IDs before dispatch. NEVER reset lost counters to zero. Incomplete reconstruction holds creation and reports unknown active capacity; use a conservative upper bound only when records support it.

Confirmed completion or termination frees active capacity. Exhaustion holds creation and reports remaining work and active capacity; it never waives Tester/Reviewer, role freshness, approval, ownership, dependency or same-file edit gates.

<a id="continuation-and-exhaustion-2"></a>
## Continuation and exhaustion

Composite platform routes observe these limits and each platform's actual capacity. At `prepare-dispatch` and `resume`, ARC enforces the installed `limits.toml` setting `max_concurrent_subagents` across all non-terminal native and bridge dispatches (`reserved`, `starting`, `running`, `unknown`). Every active native or bridge dispatch also counts as an active instance in the Orchestrator ledger. The Orchestrator ledger also tracks native assignments made without `prepare-dispatch`. A dispatch in `unknown` keeps its slot until the operator confirms termination; its slot is never released automatically. The only automatic cancellation to recover capacity applies to unstarted `reserved` leases whose `updatedAt` is at least 24 hours old. To free slots, record terminal native events with `observe`, close eligible leases with `cancel`, run `cleanup-dispatches` for eligible leases after explicit user approval, or use ARC TUI force-finish. Role timeouts are fixed: `arc_implementer` 60 minutes, `arc_tester` 60 minutes, others 20 minutes. Terminal leases (`completed`, `failed`, `cancelled`) older than 30 days are pruned automatically; non-terminal leases are never pruned. ARC configures a native host service to stop after its dispatch's `timeoutMinutes`, measured from service startup by `start-host-service`. An open or paused fix pair holds two slots, or one slot when both members are bridges, even between turns. Count each dispatch once. In a question pair, a native answerer uses one slot while it is awake and a bridge answerer only while it runs. Standalone pairs count their native members from the pair record because they have no lease.
