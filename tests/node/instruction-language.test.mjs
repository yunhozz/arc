import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Deliberate scope: authored ARC guidance and its generated policy asset only.
// Vendored references, historical documents, and language settings are separate contracts.
const instructionFiles = [
  'codex/skill/SKILL.md',
  'claude/skill/SKILL.md',
  'codex/skill/references/arc-visual-companion.md',
  'codex/skill/references/commit.md',
  'codex/skill/references/coordination.md',
  'codex/skill/references/git-recovery.md',
  'codex/skill/references/handoff-prep.md',
  'shared/skill/references/handoff-worktree.md',
  'shared/skill/references/verification-common.md',
  'shared/skill/references/planning-common.md',
  'shared/skill/references/pair-collaboration-common.md',
  'shared/skill/references/pair-procedure-common.md',
  'shared/skill/references/pair-trouble-common.md',
  'shared/skill/references/pair-final-stage-common.md',
  'shared/skill/references/pair-without-plan-common.md',
  'shared/skill/references/pair-questions-common.md',
  'shared/skill/references/pair-observation-common.md',
  'shared/skill/references/pair-standalone-common.md',
  'shared/skill/references/limits-common.md',
  'shared/skill/references/handoff-prep-common.md',
  'shared/skill/references/handoff-common.md',
  'shared/skill/references/git-recovery-common.md',
  'shared/skill/references/coordination-common.md',
  'shared/skill/references/coordination-management-common.md',
  'shared/skill/references/coordination-dispatch-common.md',
  'shared/skill/references/coordination-bridge-common.md',
  'shared/skill/references/coordination-bridge-access-common.md',
  'shared/skill/references/coordination-other-platforms-common.md',
  'shared/skill/references/handoff-direct-common.md',
  'shared/skill/references/handoff-records-common.md',
  'shared/skill/references/handoff-revision-common.md',
  'shared/skill/references/cooperative-cli-revision.md',
  'shared/skill/references/cooperative-cli.md',
  'shared/skill/references/commit-common.md',
  'shared/skill/references/arc-visual-companion-common.md',
  'codex/skill/references/worktree-creation.md',
  'codex/skill/references/handoff.md',
  'codex/skill/references/limits.md',
  'codex/skill/references/pair-collaboration.md',
  'codex/skill/references/planning.md',
  'codex/skill/references/verification.md',
  'claude/skill/references/arc-visual-companion.md',
  'claude/skill/references/commit.md',
  'claude/skill/references/coordination.md',
  'claude/skill/references/git-recovery.md',
  'claude/skill/references/handoff-prep.md',
  'claude/skill/references/worktree-creation.md',
  'claude/skill/references/handoff.md',
  'claude/skill/references/limits.md',
  'claude/skill/references/pair-collaboration.md',
  'claude/skill/references/planning.md',
  'claude/skill/references/verification.md',
  'codex/agents/arc-implementer.md',
  'codex/agents/arc-planner.md',
  'codex/agents/arc-tester.md',
  'codex/agents/arc-reviewer.md',
  'codex/agents/arc-scouter.md',
  'claude/agents/arc-implementer.md',
  'claude/agents/arc-planner.md',
  'claude/agents/arc-tester.md',
  'claude/agents/arc-reviewer.md',
  'claude/agents/arc-scouter.md',
  'docs/runtime/planner-hook-context.md',
  'lib/policy/role-policy.json',
];

for (const file of instructionFiles) {
  // Preserve the test names used before the Codex template migration.
  const label = file.startsWith('codex/agents/') ? file.replace(/\.md$/, '.toml') : file;
  test(`${label} contains English guidance without Hangul`, () => {
    const text = fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
    assert.match(text, /[A-Za-z]/, `${file}: expected nonempty English content`);
    const line = text.split('\n').findIndex(value => /\p{Script=Hangul}/u.test(value));
    assert.equal(line, -1, `${file}:${line + 1}: unexpected Hangul in English instructions`);
  });
}
