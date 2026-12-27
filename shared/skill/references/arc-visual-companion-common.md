# Visual companion — shared text

This file holds text shared by every platform's arc-visual-companion.md. Each part belongs to the section that links to it and has the same force there.

<a id="visual-companion"></a>
# Visual companion

Read before offering or operating the companion. Design discussion is distinct from Tester UI acceptance under an approved test brief.

Use visuals when they materially help design discussion or verification. Orchestrator determines actual capability/consent. Architect returns visualization needs only; DO NOT invent browser/shell access. Other depth-2 roles stay within their profile tool limits and cannot delegate visualization.

- Verify actual browser/preview capability; NEVER assume platform preview support.
- Use an available authorized local/browser flow only within Orchestrator scope.
- Separate preview artifacts from user files, record side effects and preserve unrelated work. Report unavailable capability without claiming visual verification.
- Preview location: pass `vc` under the host-provided session temporary directory as `--project-dir`; without one, use an OS temporary directory outside the repository and worktree, or run without `--project-dir`. Use a location inside the repository only when the user explicitly chooses it, then follow the upstream `.gitignore` guidance.
- If bash or node cannot run, continue with text sketches and tell the user in one line; DO NOT change permissions or the sandbox.
- NEVER commit mockup files; record decisions in the spec.
- NEVER expose secrets or publish previews without authorization.

1. At the first moment a screen, layout, flow or shape the user will see becomes a user decision, Architect MUST return a visual question (just in time, not in advance) with reason, options, user decision and complete content draft; no screen writing, server/browser operation or approval request.
2. Orchestrator offers in a separate message when visuals clarify the question, then waits for acceptance. After refusal, continue in text without reoffering unless the user raises it.
3. After acceptance, decide per question. A UI topic or companion consent does not route every question to a browser.
4. Orchestrator owns guide, server/browser, paths, live-session checks, complete keyed URL, screens/session state, feedback/events and cleanup. Clear stale screens when returning to text. Check the server before display. After replies, terminal text is primary and events supplemental.

Upstream guide/scripts: `<installed ARC>/references/superpowers/visual-companion.md` and adjacent `scripts/`. ARC guide: `references/arc-visual-companion.md`. Orchestrator supplies absolute paths and owns approval/server/browser. Missing files stop dependent work; no global fallback.

1. Run upstream relative commands from installed ARC `references/superpowers/`; Orchestrator supplies the absolute working directory.
2. Record `screen_dir`, `state_dir` and the complete keyed URL from the server or this session's `state/server-info`. NEVER guess another session path.
3. A/B highlighting proves selection display only. Separately inspect that session's exact `state_dir/events` for saved events. Clicking starts neither a chat turn nor an automatic response.
4. Tell the user to return to chat and send a follow-up after selection. On the actual next turn, reread the same events file and combine it with the current message. Current chat text is primary; events are supplemental. Chat wins conflicts; clarify missing/ambiguous feedback.
5. DO NOT infer storage from highlighting or next-turn consumption from an earlier Tester parse. Preserve imported guide/scripts.

<a id="follow-up-verification-of-approved-visual-sources"></a>
## Follow-up verification of approved visual sources

Each visual criterion requires the exact approved source location, version, approval and access state; criterion IDs, properties and comparison method; and evidence linking the actual output to its revision. Implementer reporting does not replace fresh Tester comparison.

- Record pass/mismatch/unverified and connect to proven/unmet/unverified criterion verdicts. Pass requires accessible evidence meeting the criterion; unsupported claims remain unverified.
- A missing revision link is unverified; a visible difference is a mismatch. Record them separately without inferring the current branch UI state.
- Hold comparison for inaccessible source/output or missing interpretation approval.

Static checks of policy, generated files and the manifest prove structure only, not actual role behavior, installed builds, platform CLI compliance or visual fidelity. Report changes, exclusions, checks run and omitted, criterion evidence and limits, and platform availability. Separate baseline failures. Independent progress never relaxes checks or criteria.
