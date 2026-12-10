<a id="subagent-limits"></a>
# Subagent limits

Shared text for this section: [limits-common.md#subagent-limits](limits-common.md#subagent-limits). It applies here exactly as if written in place.

<a id="counting-and-reservations"></a>
## Counting and reservations

Shared text for this section: [limits-common.md#counting-and-reservations](limits-common.md#counting-and-reservations). It applies here exactly as if written in place.

In Claude, send follow-up questions to the same agent with `SendMessage`.

<a id="continuation-and-exhaustion"></a>
## Continuation and exhaustion

Shared text for this section: [limits-common.md#continuation-and-exhaustion](limits-common.md#continuation-and-exhaustion). It applies here exactly as if written in place.

Limits and scheduling are prompt policy, not hard runtime controls. Text tests prove package consistency, not live compliance/native support.
Claude `settings.json.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` constrains its native session.
Independent sessions/accounts/platforms do not share the ledger. Agent Teams and hosted APIs are outside this contract. Verify native application separately in a supported new session.

Shared text for this section: [limits-common.md#continuation-and-exhaustion-2](limits-common.md#continuation-and-exhaustion-2). It applies here exactly as if written in place.
