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

On a Claude host:

- A native role waits with `pair_wait`.
- Wake a native role that ended with `SendMessage` to the same agent, after `attach`, and give it the new token.
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `SendMessage` and give it the new token and its pair brief.
- Watch the pair with the CLI in a background Bash command and wait for its completion notice: `node "$ARC_RUNTIME_ENTRY" pair-status --cwd C --workflow W --input -`, with `pairIds` and `waitMs: 570000` on stdin. `ARC_RUNTIME_ENTRY`, `C` and `W` are defined in [Runtime invocation path](coordination-common.md#coordination-runtime-invocation-path).
- The command returns when the pair pauses, ends or has an `attention`. Handle that first, then start the command again. When it returns after the full wait and the pair is still open, start it again. Run no short polling loop.
- DO NOT wait for a pair with a long MCP call from the main conversation.
