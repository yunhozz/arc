<a id="pair-collaboration"></a>
# Pair collaboration

Shared text for this section: [pair-collaboration-common.md#pair-collaboration](pair-collaboration-common.md#pair-collaboration). It applies here exactly as if written in place.

<a id="pair-roles"></a>
## Pair roles

Shared text for this section: [pair-collaboration-common.md#pair-roles](pair-collaboration-common.md#pair-roles). It applies here exactly as if written in place.

<a id="pair-final-stage"></a>
## Final-stage pairs

Shared text for this section: [pair-collaboration-common.md#pair-final-stage](pair-collaboration-common.md#pair-final-stage). It applies here exactly as if written in place.

<a id="pair-without-plan"></a>
## Pairs without a plan

Shared text for this section: [pair-collaboration-common.md#pair-without-plan](pair-collaboration-common.md#pair-without-plan). It applies here exactly as if written in place.

<a id="pair-messages"></a>
## Pair messages

Shared text for this section: [pair-collaboration-common.md#pair-messages](pair-collaboration-common.md#pair-messages). It applies here exactly as if written in place.

<a id="pair-orchestrator"></a>
## Orchestrator procedure

Shared text for this section: [pair-collaboration-common.md#pair-orchestrator](pair-collaboration-common.md#pair-orchestrator). It applies here exactly as if written in place.

<a id="pair-support"></a>
## Support and fallback

Shared text for this section: [pair-collaboration-common.md#pair-support](pair-collaboration-common.md#pair-support). It applies here exactly as if written in place.

On a Codex host:

- A native role waits with `pair_wait`.
- Wake a native role that ended with `followup_task` for the same agent, after `attach`, and give it the new token.
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `followup_task` and give it the new token and its pair brief.
- Watch the pair with `pair_wait` on server `arc-pair` and the `watch` token from `arc_pair_open`. One call takes up to 10 watch tokens and waits up to 570 seconds. DO NOT use `wait_agent` for a pair.
- `attention` carries `pairId`, `code`, `role` and other details; handle it, then wait again. `ended` carries `pairId`, `state` and `endReason`; remove that token from the next call.
- `paused` carries `pairId` and `pauseReason`. It reports a pause without an attention code, such as `requested`. After you send `pause`, keep waiting with the token until this status. Then handle the reason and leave the token out of further calls until the pair is `open` again, because a pair that is already paused makes the next call return at once. If no other token is left, do not call `pair_wait` until then.
- If the `arc-pair` tools are not available, which can happen when both roles are bridges, read `arc_pair_status` with a `waitMs` within the platform limit.
