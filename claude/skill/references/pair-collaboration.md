<a id="pair-collaboration"></a>
# Pair collaboration

Read when: any pair is used.

Shared text for this section: [pair-collaboration-common.md#pair-collaboration](pair-collaboration-common.md#pair-collaboration). It applies here exactly as if written in place.

<a id="pair-roles"></a>
## Pair roles

Shared text for this section: [pair-collaboration-common.md#pair-roles](pair-collaboration-common.md#pair-roles). It applies here exactly as if written in place.

<a id="pair-final-stage"></a>
## Final-stage pairs

Read when: the pair is `final-test-fix` or `review-fix`. Otherwise skip to the next heading.

Shared text for this section: [pair-final-stage-common.md#pair-final-stage](pair-final-stage-common.md#pair-final-stage). It applies here exactly as if written in place.

<a id="pair-without-plan"></a>
## Pairs without a plan

Read when: the pair is for work without a plan. Otherwise skip to the next heading.

Shared text for this section: [pair-without-plan-common.md#pair-without-plan](pair-without-plan-common.md#pair-without-plan). It applies here exactly as if written in place.

<a id="pair-questions"></a>
## Question pairs

Read when: the pair is `draft-questions` or `review-observation`. Otherwise skip to the next heading.

Shared text for this section: [pair-questions-common.md#pair-questions](pair-questions-common.md#pair-questions). It applies here exactly as if written in place.

<a id="pair-observation"></a>
### Observation pairs

Read when: the pair is `review-observation`. Otherwise skip to the next heading.

Shared text for this section: [pair-observation-common.md#pair-observation](pair-observation-common.md#pair-observation). It applies here exactly as if written in place.

<a id="pair-standalone"></a>
## Standalone pairs

Read when: the pair runs in standalone mode. Otherwise skip to the next heading.

Shared text for this section: [pair-standalone-common.md#pair-standalone](pair-standalone-common.md#pair-standalone). It applies here exactly as if written in place.

<a id="pair-messages"></a>
## Pair messages

Shared text for this section: [pair-collaboration-common.md#pair-messages](pair-collaboration-common.md#pair-messages). It applies here exactly as if written in place.

<a id="pair-orchestrator"></a>
## Orchestrator procedure

Read when: Orchestrator is about to open a pair. Otherwise skip to the next heading.

Shared text for this section: [pair-procedure-common.md#pair-orchestrator](pair-procedure-common.md#pair-orchestrator). It applies here exactly as if written in place.

### Pair trouble

Read when: a pair pauses, raises an `attention` or must be cancelled, its relay stops, a call returns `relay_busy`, or a native role ends without a message. Otherwise skip to the next heading.

Shared text for this section: [pair-trouble-common.md#pair-trouble](pair-trouble-common.md#pair-trouble). It applies here exactly as if written in place.

<a id="pair-support"></a>
## Support and fallback

Shared text for this section: [pair-collaboration-common.md#pair-support](pair-collaboration-common.md#pair-support). It applies here exactly as if written in place.

On a Claude host:

- A native role waits with `pair_wait`.
- Start a standalone role as `arc-<suffix>` with the Agent tool in the background, so that its ID returns at once. Then send `attach` at once with `role` and the returned agent ID as `agentId`. Under Mixed routing the role is `arc-routing-<suffix>`: `pair-open`, or `attach` for an `on-demand` role without `prepare`, takes its `dispatchId` before the start, and the agent ID goes to `observe` `started` as `nativeAgentId`.
- Wake a native role that ended with `SendMessage` to the same agent, after `attach`, and give it the new token. If this was the first `attach` of a standalone role, give it the token it already has.
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `SendMessage` and give it the new token and its pair brief.
- Watch the pair with the CLI in a background Bash command and wait for its completion notice: `node "$ARC_RUNTIME_ENTRY" pair-status --cwd C --workflow W --input -`, with `pairIds` and `waitMs: 3900000` on stdin. `ARC_RUNTIME_ENTRY`, `C` and `W` are defined in [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).
- The command returns when the pair pauses, ends or has an `attention`. Handle that first, then start the command again. When it returns after the full wait and the pair is still open, start it again. Run no short polling loop.
- DO NOT wait for a pair with a long MCP call from the main conversation.
