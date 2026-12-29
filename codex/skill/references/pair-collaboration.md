<a id="pair-collaboration"></a>
# Pair collaboration

Shared text for this section: [pair-collaboration-common.md#pair-collaboration](pair-collaboration-common.md#pair-collaboration). It applies here exactly as if written in place.

<a id="pair-roles"></a>
## Pair roles

Shared text for this section: [pair-collaboration-common.md#pair-roles](pair-collaboration-common.md#pair-roles). It applies here exactly as if written in place.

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
- Watch the pair with `pair_wait` on server `arc-pair` and the `watch` token from `arc_pair_open`. One call takes up to 10 watch tokens and waits up to 570 seconds. DO NOT use `wait_agent` for a pair.
- `attention` carries `pairId`, `code`, `role` and other details; handle it, then wait again. `ended` carries `pairId`, `state` and `endReason`; remove that token from the next call.
- A pause without an attention code, such as `requested`, does not end this wait. After each `waiting` result, and after you send `pause`, read `arc_pair_status`.
- If the `arc-pair` tools are not available, which can happen when both roles are bridges, read `arc_pair_status` with a `waitMs` within the platform limit.
