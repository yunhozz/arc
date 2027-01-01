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
- On the attention code `wake_member`, call `attach` for that role first, then wake its ended agent with `followup_task` and give it the new token and its pair brief. Every later turn of a native role in a fix pair opens this way. An allowed `attach` that answers `wake_member` does not end the pair, so DO NOT read `arc_pair_status` before the wake. The status check after each `attach` in [Pair trouble](pair-trouble-common.md#pair-trouble) is for a role that ended without a message. If `attach` is not allowed, DO NOT wake the role; follow Pair trouble.
- Watch the pair with `pair_wait` on server `arc-pair` and the `watch` token from `arc_pair_open`. One call takes up to 10 watch tokens and waits up to 570 seconds. DO NOT use `wait_agent` for a pair. Use the wait script of [Codex pair calls](#codex-pair-calls). If it still runs after 120 seconds, call `wait` with `yield_time_ms` 120000. Use a shorter yield only while other approved work is ready; reading for a later step is not such work.
- `attention` carries `pairId`, `code`, `role` and other details; handle it, then wait again. `ended` carries `pairId`, `state` and `endReason`; remove that token from the next call.
- `paused` carries `pairId` and `pauseReason`. It reports a pause without an attention code, such as `requested`. After you send `pause`, keep waiting with the token until this status. Then handle the reason and leave the token out of further calls until the pair is `open` again, because a pair that is already paused makes the next call return at once. If no other token is left, do not call `pair_wait` until then.
- If the `arc-pair` tools are not available, which can happen when both roles are bridges, read `arc_pair_status` with a `waitMs` within the platform limit.

<a id="codex-pair-calls"></a>
### Codex pair calls

Read when: a pair with a native role is planned. The steps are for a `task-fix` pair of two native roles; the wait script is for every pair.

Before step 1, read the pair procedure, the Tester brief slots and [task acceptance](verification.md#task-acceptance-and-final-plan-acceptance) and print the definitions of the ARC tools below, all in one call.

1. `arc_batch`: `arc_init` → `arc_record` (approval). In the same `exec`, store `{platform, cwd, workflow}` of these calls as `base`; the wait script uses it.
2. One `exec`: `arc_status` and the instruction fingerprint.
3. `arc_batch`: `arc_record` (task) → `arc_handoff_record_write` → `arc_prepare` (`assign-agent`) → `arc_prepare_dispatch`. Then call `arc_pair_open` on its own with the returned `dispatchId`, because a batch stops before it with `brief_input_required`. Store the `result` of its answer as `pair`. Print the new revision, the `dispatchId` and, of the tokens, only the Implementer's.
4. `spawn_agent`, then one `exec`: `arc_batch` (`arc_observe` `started` → `arc_result` → `arc_handoff_record_write`), then the wait script.
5. On `start_member`: `spawn_agent`, then one `exec`: `arc_observe` `started`, `sleep 3` with `tools.exec_command` so that the relay clears the attention, then the wait script.
6. On `wake_member`: `followup_task` with the printed token, then the wait script.

The `exec` of steps 4 to 6 is a further exception to [Batch calls](coordination-common.md#coordination-context-discipline-and-handoffs). Go on only when the call before returned `exitCode` 0 and `decision` `allow`; otherwise print the answer and stop. NEVER add a verdict, staging, an acceptance or a commit. Between the steps, read a status only for a problem that the pair raised.

The `// @exec` line stays the first line of an `exec` that makes other calls before the script.

```js
// @exec: {"yield_time_ms": 120000}
const p = load("pair"), read = r => JSON.parse(r.content[0].text);
let w;
do w = read(await tools.mcp__arc_pair__pair_wait({tokens: [p.tokens.watch]})); while (w.status === "waiting");
text(w);
if (w.code === "start_member" && w.dispatchId) text(p.tokens[w.role]);
if (w.code === "wake_member") text(read(await tools.mcp__arc__arc_pair_control({...load("base"), input: {pairId: w.pairId, requestId: "<new ID>", action: "attach", role: w.role}})));
```
