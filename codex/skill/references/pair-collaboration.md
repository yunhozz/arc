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

On a Codex host:

- A native role of a fix pair ends its turn when `pair_send` returns `end_turn`. A native role of a question pair waits with `pair_wait`.
- Start a standalone role with `spawn_agent` and `agent_type: "arc_<suffix>"`, then send `attach` at once with `role` and the returned thread ID as `agentId`. Under Mixed routing the role is `arc_routing_<suffix>`: `pair-open`, or `attach` for an `on-demand` role without `prepare`, takes its `dispatchId` before the start, and the thread ID goes to `observe` `started` as `nativeAgentId`.
- Wake a native role that ended with `followup_task` for the same agent, after `attach`, and give it the new token. If this was the first `attach` of a standalone role, give it the token it already has.
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `followup_task` and give it the new token and its pair brief. Every later turn of a native role in a fix pair opens this way.
- Watch the pair with `pair_wait` on server `arc-pair` and the `watch` token from `arc_pair_open`. One call takes up to 10 watch tokens and waits up to 570 seconds. DO NOT use `wait_agent` for a pair.
- `attention` carries `pairId`, `code`, `role` and other details; handle it, then wait again. `ended` carries `pairId`, `state` and `endReason`; remove that token from the next call.
- `paused` carries `pairId` and `pauseReason`. It reports a pause without an attention code, such as `requested`. After you send `pause`, keep waiting with the token until this status. Then handle the reason and leave the token out of further calls until the pair is `open` again, because a pair that is already paused makes the next call return at once. If no other token is left, do not call `pair_wait` until then.
- If the `arc-pair` tools are not available, which can happen when both roles are bridges, read `arc_pair_status` with a `waitMs` within the platform limit.
