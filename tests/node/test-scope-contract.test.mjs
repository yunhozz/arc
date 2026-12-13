import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {renderAgentProfile} from '../../lib/prompts/render.mjs';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import {effectiveSection, effectiveText} from './fixtures/effective-doc.mjs';
import rulePins from './fixtures/rule-pins.json' with { type: 'json' };

const platforms = ['claude', 'codex', 'gemini', 'grok'];
const anchorId = 'id="test-scope-and-result-comparison"';
const anchor = `<a ${anchorId}></a>`;
const heading = '## Test scope and result comparison';
const riskAnchor = '<a id="risk-scaled-execution"></a>';
const modeField = '`mode: task | final | baseline`';
const substituteHeading = '**Trigger substitute checks**';
const undeterminableReport = 'item, cause, substitute checks run and remaining unverified scope';
const runtimeCommandsAnchor = 'final-verification-runtime-commands';
const finalPlanRecheckId = 'review.final-plan-recheck';
const oldFinalPlanRecheckSentence = 'Separate Tester findings follow Implementer → Tester.';
const pinText = id => rulePins.rules.find(rule => rule.id === id).text;
const plannerFinalPlanRecheckSentence = pinText('RP-582');
const reviewerVerificationSentence = pinText('RP-583');
const reviewerFindingsSentence = pinText('RP-584');
const finalPlanRecheckSentence = pinText('RP-785');
const finalPlanRecheckSequence = ['RP-786', 'RP-785', 'RP-787'].map(pinText).join(' ');
const oldReviewerVerificationPhrase = 'Tester owns functional/test verification';
const profileRoles = ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer'];
const wholePlanReviewerRule = pinText('RP-586');
const retiredPhrases = [
  'Final verification is run by Orchestrator',
  "Compare failures with the brief's baseline",
  'Orchestrator runs final verification',
  'In final verification list the union',
  "full regression only in Orchestrator's final verification",
  'full regression only in final QA verification when triggered.',
  'full regression only in final Tester verification when triggered.',
  'runs it once without further authorization',
  'provisional full-regression trigger judgment',
  'Full regression failures follow the base check below.',
  '**Full regression** runs once within final verification',
  "plus full regression once when the brief's provisional judgment",
  'Final mode does not rerun the union of tests that task Tester already passed.',
  `${pinText('RP-486')} and substitute checks for applicable triggers at the verified HEAD`,
  'in one line of the final report and adds no question',
  'the only exception is the approved full regression follow-up in final mode',
  'runs it as a follow-up',
  'alongside the approved full regression follow-up',
  'without waiting for the answer',
  'when final verification starts',
  'at final-mode entry',
  'as its follow-up',
  "Tester's follow-up brief",
  'the follow-up adds none',
  'approval comes at the question before final mode',
  'the brief sets that option and its value (for example',
  'expires when HEAD changes',
  'follows the expiry rule above',
  'asks again under the same rules',
  'for an approval given after assignment',
  'A full regression approved after the final-mode Tester was assigned',
  'when approval comes after the final-mode Tester was assigned',
  're-asking an expired approval',
  'except when re-asking',
  '(i) approve full regression',
  'runs once per approval',
  'When the user approved full regression before the final-mode Tester was assigned',
  'When the expired approval resolved',
  'Orchestrator assigns the final-mode Tester only after',
  "assigns to the task's Tester. A documentation-only",
  'check; the CLI has no acceptance path',
  'NEVER enable additional access by default for Tester.',
  'it runs a full suite only when the plan step names that suite',
];
const retiredFinalOrderPhrases = [
  'MAY run concurrently',
  'even after the final Reviewer has started',
  'which may run concurrently with the final Reviewer',
  'while Reviewer and independent work continue',
];
const testScopeLink = /\[[^\]\n]+\]\(verification\.md#test-scope-and-result-comparison\)/g;
const sectionPhrases = [
  'related to the change',
  substituteHeading,
  'A shared module is',
  'in isolation',
  'rerun count',
  're-changed',
  'base worktree',
  'new-failure candidate',
  'fresh Tester assignment',
  'diagnosis, not an automatic retry',
  'shard manifest',
];

export function assertTestScopeSection(text, body) {
  const lines = text.split('\n').map(line => line.trimEnd());
  assert.equal(text.split(anchorId).length - 1, 1, 'test-scope anchor must occur once');
  assert.equal(lines.filter(line => line === heading).length, 1, 'test-scope heading must occur once');
  const anchorIndex = lines.indexOf(anchor);
  const headingIndex = lines.indexOf(heading);
  const riskIndex = lines.indexOf(riskAnchor);
  assert.ok(anchorIndex >= 0, 'test-scope anchor tag must be present');
  assert.equal(headingIndex, anchorIndex + 1, 'heading must follow its anchor');
  assert.ok(headingIndex < riskIndex, 'test scope must precede risk-scaled execution');
  for (const phrase of sectionPhrases) {
    assert.ok(body.includes(phrase), `test-scope body must include ${phrase}`);
  }
}

export function assertTestScopeLink(text, name) {
  assert.equal([...text.matchAll(testScopeLink)].length, 1, `${name} must contain exactly one complete test-scope link`);
}

function assertOccursOnce(text, phrase) {
  assert.equal(text.split(phrase).length - 1, 1, `must contain exactly once: ${phrase}`);
}

const profileSteps = {
  tester: ['1. Use the shared brief,', '5. Structural checks'],
  implementer: ['7. Connect criteria'],
  planner: ['Return one complete plan draft'],
};

export function assertProfileTestScope(text, role) {
  const lines = text.split('\n');
  for (const label of profileSteps[role]) {
    assert.equal(lines.filter(line => line.startsWith(label)).length, 1, label);
  }
}

const registrySource = readFileSync(new URL('../../lib/prompts/agent-fragments.json', import.meta.url), 'utf8');
const registry = JSON.parse(registrySource);
const readAgent = path => readFileSync(new URL(`../../${path}`, import.meta.url));
function renderAgent(path) {
  const prefix = 'codex/agents/';
  if (path.startsWith(prefix)) {
    const installedName = path.slice(prefix.length).replace(/\.md$/, '.toml');
    return renderAgentProfile(`${prefix}${installedName}`, readAgentTemplate('codex', installedName), registry).toString();
  }
  return renderAgentProfile(path, readAgent(path), registry).toString();
}
const readPlatformReference = effectiveText;
const renderPlatformProfile = (platform, role) =>
  renderAgent(`${platform}/agents/arc-${role}.md`);
const verification = platform => readPlatformReference(platform, 'verification');
const testScope = platform => effectiveSection(platform, 'verification', heading);
const findParagraph = (text, prefix) => text.split('\n\n').find(paragraph => paragraph.startsWith(prefix)) ?? '';
function scopeStructure(platform) {
  const local = readAgent(`${platform}/skill/references/verification.md`).toString();
  const scope = local.slice(local.indexOf(anchor), local.indexOf(riskAnchor) + riskAnchor.length);
  return scope.split('\n').filter(line => /^(#{1,6} |<a id=")/.test(line));
}

function assertPhrases(text, phrases, source) {
  for (const phrase of phrases) {
    assert.ok(text.includes(phrase), `${source} must include ${phrase}`);
  }
}

test('mode field and single-mode assignment', () => {
  for (const platform of platforms) {
    const brief = readPlatformReference(platform, 'handoff-prep').split('### Verification brief inputs\n\n')[1] ?? '';
    for (const [name, content] of [
      ['verification test scope', testScope(platform)],
      ['Verification brief inputs', brief],
      ['rendered Tester', renderPlatformProfile(platform, 'tester')],
    ]) {
      assertPhrases(content, [modeField], `${platform} ${name}`);
    }
  }
});

test('task mode forbids full regression and reverse dependency search', () => {
  for (const platform of platforms) {
    assert.ok(findParagraph(testScope(platform), '**Task mode**'), platform);
  }
});

test('bridge-safe run rules sit in their paragraphs on every platform', () => {
  const paragraphs = [
    ['**Task mode**', ['RP-936']],
    ['**Command execution:**', ['RP-937', 'RP-938', 'RP-939', 'RP-940', 'RP-1001', 'RP-950', 'RP-857']],
    ['**Suite parallelism:**', ['RP-464', 'RP-941']],
    ['**Full regression shards:**', ['RP-942']],
    ['**Result comparison:**', ['RP-943']],
  ];
  const steps = [
    ['1. ', ['RP-944', 'RP-945']],
    ['2. ', ['RP-946', 'RP-947', 'RP-1002', 'RP-948', 'RP-949']],
  ];
  for (const platform of platforms) {
    const scope = testScope(platform);
    for (const [prefix, ids] of paragraphs) {
      assertPhrases(findParagraph(scope, prefix), ids.map(pinText), `${platform} ${prefix}`);
    }
    assertOccursOnce(verification(platform), [pinText('RP-940'), pinText('RP-1001')].join(' '));
    assert.ok(!findParagraph(scope, '**Suite parallelism:**').includes('for any other reason'), platform);

    const tester = renderPlatformProfile(platform, 'tester');
    const lines = tester.split('\n');
    for (const [prefix, ids] of steps) {
      const line = lines.find(line => line.startsWith(prefix)) ?? '';
      for (const id of ids) {
        const phrase = pinText(id);
        assertOccursOnce(line, phrase);
        assertOccursOnce(tester, phrase);
      }
    }
    for (const role of profileRoles.filter(role => role !== 'tester')) {
      const profile = renderPlatformProfile(platform, role);
      for (const id of ['RP-945', ...steps[1][1]]) {
        assert.ok(!profile.includes(pinText(id)), `${platform} ${role} must omit ${id}`);
      }
    }
  }
});

test('final mode lists four categories and affected tool conditions', () => {
  const expectedStructure = scopeStructure(platforms[0]);
  for (const platform of platforms) {
    const section = testScope(platform);
    assert.ok(findParagraph(section, '**Final mode**'), platform);
    assert.ok(findParagraph(section, 'Read-only reverse dependency search'), platform);
    assert.deepEqual(scopeStructure(platform), expectedStructure, `${platform} test-scope headings and anchors`);
  }
});

test('final mode runs six categories with the combined related tests', () => {
  const combined = ['RP-410', 'RP-969', 'RP-970', 'RP-971'].map(pinText).join(' ');
  for (const platform of platforms) {
    const paragraph = findParagraph(testScope(platform), '**Final mode**');
    assertPhrases(paragraph, [combined], platform);
    assertOccursOnce(verification(platform), combined);
  }
});

test('final behavior checks paragraph sits between reverse dependency search and trigger substitute checks', () => {
  const phrases = ['RP-972', 'RP-973', 'RP-974', 'RP-975', 'RP-976', 'RP-977'].map(pinText);
  for (const platform of platforms) {
    const paragraphs = testScope(platform).split('\n\n');
    const matches = paragraphs.filter(paragraph => paragraph.startsWith('**Final behavior checks**'));
    assert.equal(matches.length, 1, platform);
    const index = paragraphs.indexOf(matches[0]);
    assert.ok(paragraphs[index - 1]?.startsWith('Read-only reverse dependency search'), platform);
    assert.ok(paragraphs[index + 1]?.startsWith(substituteHeading), platform);
    assertPhrases(matches[0], phrases, platform);
  }
});

test('rendered Tester puts final-mode rules in the approved steps', () => {
  const ids = ['RP-985', 'RP-996', 'RP-986', 'RP-987'];
  const phrases = ids.map(pinText);
  for (const platform of platforms) {
    const tester = renderPlatformProfile(platform, 'tester');
    const lines = tester.split('\n');
    const first = lines.find(line => line.startsWith('1. ')) ?? '';
    for (const phrase of phrases) {
      assertOccursOnce(first, phrase);
      assertOccursOnce(tester, phrase);
    }
    const [mode, fullRegression, behavior, shard] = phrases.map(phrase => first.indexOf(phrase));
    assert.equal(fullRegression, mode + phrases[0].length + 1, platform);
    assert.ok(fullRegression < behavior && behavior < shard, platform);
    const sixth = lines.find(line => line.startsWith('6. ')) ?? '';
    assertPhrases(sixth, ['or final behavior checks'], platform);
    for (const role of profileRoles.filter(role => role !== 'tester')) {
      const profile = renderPlatformProfile(platform, role);
      for (const id of ids.slice(0, 3)) {
        assert.ok(!profile.includes(pinText(id)), `${platform} ${role} must omit ${id}`);
      }
    }
  }
});

test('foreground command execution rule is confined to the prescribed Implementer and Tester steps', () => {
  const command = pinText('RP-540');
  const steps = {
    implementer: '4. ',
    tester: '2. ',
  };
  for (const platform of platforms) {
    for (const role of profileRoles) {
      const profile = renderPlatformProfile(platform, role);
      const label = `${platform} ${role}`;
      const lineStart = steps[role];
      assert.equal(profile.split(command).length - 1, lineStart ? 1 : 0, label);
      if (lineStart) {
        const matchingLines = profile.split('\n').filter(line => line.includes(command));
        assert.equal(matchingLines.length, 1, label);
        assert.ok(matchingLines[0].startsWith(lineStart), label);
      }
    }
  }
});

test('retired long command wait rule is absent from the registry and all rendered profiles', () => {
  const retiredRule = /Wait once for long commands/;
  assert.doesNotMatch(registrySource, retiredRule);
  for (const platform of platforms) {
    for (const role of profileRoles) {
      assert.doesNotMatch(renderPlatformProfile(platform, role), retiredRule, `${platform} ${role}`);
    }
  }
});

test('command execution paragraph immediately follows Final mode in each reference', () => {
  for (const platform of platforms) {
    const matches = verification(platform).split('\n\n')
      .filter(paragraph => paragraph.startsWith('**Command execution:**'));
    assert.equal(matches.length, 1, platform);
    const paragraphs = testScope(platform).split('\n\n');
    const finalModeIndex = paragraphs.findIndex(paragraph => paragraph.startsWith('**Final mode**'));
    assert.ok(finalModeIndex >= 0, platform);
    assert.ok(paragraphs[finalModeIndex + 1]?.startsWith('**Command execution:**'), platform);
  }
});

test('suite parallelism paragraph immediately follows Command execution in each reference', () => {
  for (const platform of platforms) {
    const paragraphs = testScope(platform).split('\n\n');
    const matches = paragraphs.filter(paragraph => paragraph.startsWith('**Suite parallelism:**'));
    assert.equal(matches.length, 1, platform);
    const commandIndex = paragraphs.findIndex(paragraph => paragraph.startsWith('**Command execution:**'));
    assert.ok(commandIndex >= 0, platform);
    assert.ok(paragraphs[commandIndex + 1]?.startsWith('**Suite parallelism:**'), platform);
    assert.ok(paragraphs[commandIndex + 2]?.startsWith('Read-only reverse dependency search'), platform);
  }
});

test('trigger substitute checks table', () => {
  const cases = [
    ['(1) Shared module', ['reverse dependencies', 'static import, require, load and path-string references', 'mirrors and generated outputs', 'nearest package manifest directory', 'otherwise the test directory', 'suspected dynamic reference']],
    ['(2) Integrated changes', ['incoming changes and conflict-resolution files', 'commit or tree hash', 'uncertain integration history']],
    ['(3) Dependencies', ['lockfile diff', 'resolved version changed', 'transitive dependencies', 'missing or unreadable lockfile']],
    ['(3) Language, runtime, build or test configuration', ['one representative test per package or test directory', 'project-declared smoke tests first', 'lexicographically first test file', 'record why', 'unidentifiable package or test layout']],
    ['(4) Public interface', ['identifiers, CLI option strings and configuration keys', 'all contract tests', 'consumers outside the repository are unverified', 'suspected dynamic reference']],
  ];
  for (const platform of platforms) {
    const section = testScope(platform);
    assert.ok(findParagraph(section, substituteHeading), platform);
    assert.ok(findParagraph(section, 'Planner records a provisional trigger judgment'), platform);
    const table = findParagraph(section, '| Trigger | Substitute check |');
    for (const [trigger, phrases] of cases) {
      const row = table.split('\n').find(line => line.startsWith(`| ${trigger} |`)) ?? '';
      assertPhrases(row, phrases, `${platform} ${trigger}`);
    }
  }
});

test('impact procedure order', () => {
  const steps = [
    'same commit or tree hash',
    'affected tool',
    'reverse dependencies',
    'expand the boundary one step',
    'report as undeterminable (unverified)',
  ];
  for (const platform of platforms) {
    const section = testScope(platform);
    const impact = findParagraph(section, '1. Reuse evidence');
    const lines = impact.split('\n');
    assert.equal(lines.length, steps.length, platform);
    let previousIndex = -1;
    for (const [index, phrase] of steps.entries()) {
      assert.ok(lines[index].startsWith(`${index + 1}. `), `${platform} step ${index + 1}`);
      const position = impact.indexOf(phrase);
      assert.ok(position > previousIndex, `${platform} impact procedure order: ${phrase}`);
      assertPhrases(lines[index], [phrase], platform);
      previousIndex = position;
    }
    assertOccursOnce(section, pinText('RP-560'));
  }
});

test('undeterminable report and disposition', () => {
  for (const platform of platforms) {
    assertPhrases(findParagraph(testScope(platform), '**Undeterminable scope**'), [
      undeterminableReport,
      '(i) substitute the project CI full test results',
      '(ii) disposition as unverified',
      'full regression is not offered',
    ], platform);
    assertOccursOnce(renderPlatformProfile(platform, 'tester'), undeterminableReport);
    assertOccursOnce(verification(platform), pinText('RP-564'));
  }
});

test('approved full regression runs within final mode', () => {
  const decisionRules = ['RP-565', 'RP-869', 'RP-1004', 'RP-904', 'RP-978', 'RP-979', 'RP-1000', 'RP-980', 'RP-981'].map(pinText);
  const replacesCombinedRun = pinText('RP-995');
  for (const platform of platforms) {
    const scope = testScope(platform);
    const finalMode = findParagraph(scope, '**Final mode**');
    assertPhrases(finalMode, [[pinText('RP-971'), replacesCombinedRun].join(' ')], platform);
    assertOccursOnce(finalMode, replacesCombinedRun);
    assertOccursOnce(verification(platform), replacesCombinedRun);
    assertPhrases(finalMode, [[pinText('RP-416'), pinText('RP-1003')].join(' ')], platform);
    assertOccursOnce(verification(platform), pinText('RP-1003'));

    const paragraph = findParagraph(scope, '**Approved full regression**');
    assert.ok(paragraph.includes('lease.timeoutMinutes'), platform);
    assertPhrases(paragraph, decisionRules, platform);
    assertPhrases(paragraph, [[pinText('RP-869'), pinText('RP-1004')].join(' ')], platform);
    assert.ok(paragraph.endsWith([pinText('RP-981'), pinText('RP-905')].join(' ')), platform);
    assert.ok(!paragraph.includes('adds no question'), platform);
    assertOccursOnce(verification(platform), pinText('RP-569'));
    assertOccursOnce(verification(platform), pinText('RP-570'));
    assertOccursOnce(verification(platform), pinText('RP-1004'));
    assertOccursOnce(findParagraph(scope, '**Full regression baseline:**'), pinText('RP-873'));
  }
});

test('approved full regression keeps the workflow decision rule after the answer rule', () => {
  const consecutiveRules = ['RP-979', 'RP-1000', 'RP-980'].map(pinText).join(' ');
  for (const platform of platforms) {
    const paragraph = findParagraph(testScope(platform), '**Approved full regression**');
    assertPhrases(paragraph, [consecutiveRules], platform);
  }
});

test('full regression shards paragraph sits between Approved full regression and CI substitution', () => {
  for (const platform of platforms) {
    const paragraphs = testScope(platform).split('\n\n');
    const matches = paragraphs.filter(paragraph => paragraph.startsWith('**Full regression shards:**'));
    assert.equal(matches.length, 1, platform);
    assertPhrases(matches[0], [pinText('RP-982')], platform);
    const approvedIndex = paragraphs.findIndex(paragraph => paragraph.startsWith('**Approved full regression**'));
    assert.ok(approvedIndex >= 0, platform);
    assert.ok(paragraphs[approvedIndex + 1]?.startsWith('**Full regression shards:**'), platform);
    assert.ok(paragraphs[approvedIndex + 2]?.startsWith('**CI substitution**'), platform);
  }
});

test('ci substitution conditions', () => {
  for (const platform of platforms) {
    assert.ok(findParagraph(testScope(platform), '**CI substitution**'), platform);
  }
});

test('planning final verification excludes full regression by default', () => {
  const plannerRules = ['RP-990', 'RP-991'];
  for (const platform of platforms) {
    const planning = effectiveText(platform, 'planning');
    assertOccursOnce(planning, pinText('RP-988'));
    assertOccursOnce(planning, pinText('RP-989'));
    const fullAuto = effectiveSection(platform, 'planning', '## Full Auto run mode');
    const expectedRow = pinText('RP-992');
    const matchingRows = planning.split('\n').filter(line => line === expectedRow);
    assert.ok(fullAuto.split('\n').includes(expectedRow), platform);
    assert.equal(matchingRows.length, 1, platform);

    const planner = renderPlatformProfile(platform, 'planner');
    for (const id of plannerRules) {
      assertOccursOnce(planner, pinText(id));
    }
    for (const role of ['architect', 'tester']) {
      const profile = renderPlatformProfile(platform, role);
      for (const id of plannerRules) {
        assert.ok(!profile.includes(pinText(id)), `${platform} ${role} must omit ${id}`);
      }
    }
  }
});

test('full regression remains a user decision across verification, planning and role profiles', () => {
  const designPath = 'docs/superpowers/specs/2026-12-13-full-regression-user-gate-design.md';
  assert.ok(rulePins.rules.find(rule => rule.id === 'RP-499').origin.includes(designPath));
  assert.ok(!rulePins.rules.some(rule => rule.id === 'RP-1014'), 'rule pins must omit RP-1014');
  const retiredRules = [
    "Unless the user's request explicitly asks for full regression",
    'Unless the user explicitly requested full regression',
    'approving a spec or plan that mentions full regression',
    'one fresh `mode: final` Tester that runs only that full regression',
    "or the user's own explicit message before its acceptance",
    'the single Tester for work without a plan',
  ];
  const planningReview = "For plans, verify that each task's required checks follow [Top-level plan tasks](#top-level-plan-tasks).";
  const assertRetiredRulesAbsent = (source, label) => {
    for (const rule of retiredRules) {
      assert.ok(!source.includes(rule), `${label} must omit ${rule}`);
    }
  };
  assertRetiredRulesAbsent(JSON.stringify(rulePins), 'rule pins');
  for (const platform of platforms) {
    const scope = testScope(platform);
    const verificationDocument = verification(platform);
    for (const [prefix, ids] of [
      ['**Final mode**', ['RP-409', 'RP-1008']],
      ['**Approved full regression**', ['RP-565', 'RP-1009', 'RP-1010', 'RP-1011']],
      ['**Full regression baseline:**', ['RP-871']],
    ]) {
      const sequence = ids.map(pinText).join(' ');
      assert.ok(findParagraph(scope, prefix).startsWith(sequence), `${platform} must start ${prefix} with ${ids.join(', ')}`);
      for (const id of ids) assertOccursOnce(verificationDocument, pinText(id));
    }
    for (const id of ['RP-569', 'RP-869', 'RP-1004']) {
      assertOccursOnce(findParagraph(scope, '**Approved full regression**'), pinText(id));
      assertOccursOnce(verificationDocument, pinText(id));
    }

    const planning = effectiveText(platform, 'planning');
    assertPhrases(planning, [[planningReview, pinText('RP-1012')].join(' ')], platform);
    assertOccursOnce(planning, pinText('RP-1012'));
    assertRetiredRulesAbsent(verificationDocument, `${platform} verification`);
    assertRetiredRulesAbsent(planning, `${platform} planning`);
    for (const role of profileRoles) {
      const profile = renderPlatformProfile(platform, role);
      assertRetiredRulesAbsent(profile, `${platform} ${role}`);
      if (role === 'architect') assertOccursOnce(profile, pinText('RP-1013'));
      if (role === 'planner' || role === 'tester') {
        assert.ok(!profile.includes(pinText('RP-1013')), `${platform} ${role} must omit RP-1013`);
      }
    }
  }

  assertRetiredRulesAbsent(registrySource, 'fragment registry');
  for (const reference of ['verification', 'planning']) {
    const path = `shared/skill/references/${reference}-common.md`;
    assertRetiredRulesAbsent(readAgent(path).toString(), path);
  }
});

test('planner and brief inputs', () => {
  for (const platform of platforms) {
    assertProfileTestScope(renderPlatformProfile(platform, 'planner'), 'planner');
    const brief = effectiveSection(platform, 'handoff-prep', '### Verification brief inputs');
    assert.ok(brief.includes(modeField), platform);
    assert.ok(brief.includes([pinText('RP-459'), pinText('RP-993')].join(' ')), platform);
  }
});

test('final-mode results are not cooperative checks', () => {
  for (const platform of platforms) {
    const section = effectiveSection(platform, 'verification', '## Verification lifecycle in the cooperative CLI');
    assertPhrases(section, ['`operation: "review"`', '`scope: "final"`'], platform);
    assertOccursOnce(verification(platform), pinText('RP-983'));
    assertOccursOnce(verification(platform), pinText('RP-984'));
  }
});

test('ARC agent fragments omit the project suite instruction', () => {
  assert.doesNotMatch(registrySource, /project suite/i);
});

test('canonical final-plan-recheck policy routes final verification failures to Tester', () => {
  const policy = JSON.parse(readAgent('lib/policy/role-policy.json'));
  const rules = policy.rules.filter(rule => rule.id === finalPlanRecheckId);
  assert.equal(rules.length, 1);
  const [{id, roles, effect, controls, text}] = rules;
  assert.deepEqual({id, roles, effect, controls}, {
    id: finalPlanRecheckId,
    roles: ['orchestrator', 'scouter', 'planner', 'implementer', 'tester', 'reviewer'],
    effect: 'require',
    controls: {codex: 'prompt', claude: 'prompt', gemini: 'prompt', grok: 'prompt'},
  });
  assert.ok(!text.includes(oldFinalPlanRecheckSentence));
  assertOccursOnce(text, finalPlanRecheckSentence);
  assert.ok(text.includes(finalPlanRecheckSequence));
});

test('failure disposition steps keep their order in the canonical rule and its projections', () => {
  const policy = JSON.parse(readAgent('lib/policy/role-policy.json'));
  const canonical = policy.rules.find(rule => rule.id === 'scope.non-escalation').text;
  const sources = [['canonical', canonical]];
  for (const platform of ['codex', 'claude']) {
    const core = `${platform}/skill/SKILL.md`;
    sources.push([core, readAgent(core).toString()]);
    for (const role of profileRoles.filter(role => role !== 'architect')) {
      const profile = `${platform}/agents/arc-${role}.md`;
      sources.push([profile, readAgent(profile).toString()]);
    }
  }
  const steps = ['RP-791', 'RP-792', 'RP-793', 'RP-794', 'RP-795'].map(pinText);
  for (const [source, text] of sources) {
    const body = text.replace(/\s+/g, ' ');
    let end = 0;
    for (const step of steps) {
      const start = body.indexOf(step, end);
      assert.ok(start >= 0, `${source}: missing or out-of-order step ${step}`);
      end = start + step.length;
    }
  }
});

test('policy and fragment sources omit the retired final order phrases', () => {
  for (const path of [
    'lib/policy/role-policy.json',
    'lib/prompts/agent-fragments.json',
    'shared/skill/runtime/role-policy.json',
  ]) {
    const source = readAgent(path).toString();
    for (const phrase of retiredFinalOrderPhrases) {
      assert.ok(!source.includes(phrase), `${path} must omit ${phrase}`);
    }
  }
});

for (const platform of platforms) {
  const references = new URL(`../../${platform}/skill/references/`, import.meta.url);
  const readReference = name => readFileSync(new URL(name, references), 'utf8');
  const readEffectiveReference = name => effectiveText(platform, name.slice(0, -3));
  const profilePath = role => `${platform}/agents/arc-${role}.md`;

  test(`${platform} planner render places the final-plan-recheck sentence exactly once`, () => {
    assertOccursOnce(renderAgent(profilePath('planner')), plannerFinalPlanRecheckSentence);
    assert.ok(!renderAgent(profilePath('architect')).includes(plannerFinalPlanRecheckSentence));
  });

  test(`${platform} reviewer render places the final verification sentences exactly once`, () => {
    const reviewer = renderAgent(profilePath('reviewer'));
    assertOccursOnce(reviewer, reviewerVerificationSentence);
    assertOccursOnce(reviewer, reviewerFindingsSentence);
    assert.ok(!reviewer.includes(oldReviewerVerificationPhrase));
    assert.ok(reviewer.includes(`after required Tester/focused checks and Tester rechecks. ${reviewerVerificationSentence}\n`));
    assert.ok(reviewer.includes(`before this final stage. ${reviewerFindingsSentence}\n`));
  });

  test(`${platform} non-reviewer renders omit the reviewer verification sentences`, () => {
    for (const role of profileRoles.filter(role => role !== 'reviewer')) {
      const rendered = renderAgent(profilePath(role));
      assert.ok(!rendered.includes(reviewerVerificationSentence), profilePath(role));
      assert.ok(!rendered.includes(reviewerFindingsSentence), profilePath(role));
    }
  });

  const policySources = [
    ...profileRoles.filter(role => role !== 'architect').map(role => [profilePath(role)]),
    ...['planning', 'handoff', 'verification'].map(name => [`${platform}/skill/references/${name}.md`, name]),
  ];
  for (const [path, reference] of policySources) {
    const testPath = platform === 'codex' && !reference ? path.replace(/\.md$/, '.toml') : path;
    test(`${testPath} places the final-plan-recheck sentence in its managed rule exactly once`, () => {
      const source = readAgent(path).toString();
      const effective = reference ? effectiveText(platform, reference) : source;
      assert.ok(!effective.includes(oldFinalPlanRecheckSentence));
      assertOccursOnce(source, finalPlanRecheckSentence);
      const managed = source.split('[ARC role policy: contract begin]')[1]?.split('[ARC role policy: contract end]')[0];
      assertOccursOnce(managed ?? '', `- [${finalPlanRecheckId}] `);
      const rule = managed?.split('\n').find(line => line.startsWith(`- [${finalPlanRecheckId}] `));
      assert.ok(rule?.includes(finalPlanRecheckSequence));
    });
  }

  test(`${platform} verification defines test scope before risk-scaled execution`, () => {
    assertTestScopeSection(readReference('verification.md'), effectiveSection(platform, 'verification', heading));
  });

  test(`${platform} test scope paragraphs match the approved text`, () => {
    const verification = effectiveText(platform, 'verification');
    const paragraphs = verification.split('\n\n');
    for (const prefix of ['**Final mode**', substituteHeading, '**Baseline:**', '**Result comparison:**']) {
      assert.equal(paragraphs.filter(text => text.startsWith(prefix)).length, 1, prefix);
    }
    const structuredResults = ['RP-446', 'RP-447', 'RP-448'].map(pinText).join(' ');
    assertOccursOnce(verification, structuredResults);
    const resultComparison = findParagraph(verification, '**Result comparison:**');
    assert.ok(resultComparison.includes([pinText('RP-445'), structuredResults, pinText('RP-943'), pinText('RP-449')].join(' ')));
  });

  test(`${platform} verification omits the runtime commands section`, () => {
    const effective = effectiveText(platform, 'verification');
    for (const phrase of [runtimeCommandsAnchor, '## Final verification runtime commands', 'verify-cli', 'arc/verify']) {
      assert.ok(!effective.includes(phrase), `must omit ${phrase}`);
    }
    const lines = readReference('verification.md').split('\n');
    const riskIndex = lines.indexOf(riskAnchor);
    assert.equal(lines[riskIndex - 1], '');
    assert.ok(lines[riskIndex - 2]?.startsWith('Shared text for this section: [verification-common.md#test-scope-and-result-comparison]'));
  });

  test(`${platform} handoff-prep brief inputs cite the approved base`, () => {
    const reference = effectiveText(platform, 'handoff-prep');
    const section = effectiveSection(platform, 'handoff-prep', '### Verification brief inputs');
    assertPhrases(section, [modeField, '`mode: task`', '`mode: final`'], platform);
    assert.ok(!reference.includes('runId'));
    assert.ok(!reference.includes('baseline record reference'));
  });

  test(`${platform} final Reviewer starts only after final-mode Tester work concludes`, () => {
    const verification = effectiveText(platform, 'verification');
    const finalReview = ['RP-416', 'RP-417', 'RP-418'].map(pinText);
    for (const sentence of finalReview) assertOccursOnce(verification, sentence);
    assert.ok(findParagraph(testScope(platform), '**Final mode**')
      .endsWith([pinText('RP-415'), finalReview[0], pinText('RP-1003'), ...finalReview.slice(1)].join(' ')));
  });

  test(`${platform} base verdict sentences sit in place`, () => {
    const baseline = findParagraph(testScope(platform), '**Baseline:**');
    assert.ok(baseline.includes(['RP-437', 'RP-438', 'RP-439'].map(pinText).join(' ')));
    assert.ok(!baseline?.includes('never under `.claude/worktrees/` or inside the execution target worktree'));
  });

  test(`${platform} preservation rule allows only the ARC-owned base worktree exception`, () => {
    const skill = readAgent(`${platform}/skill/SKILL.md`).toString();
    const preservation = skill.split('\n').find(line => line.startsWith('- **Preservation rule:**'));
    const link = /\]\(references\/verification\.md#test-scope-and-result-comparison\)/g;
    assert.equal([...(preservation ?? '').matchAll(link)].length, 1, platform);
    assertOccursOnce(skill, pinText('RP-103'));
    assert.ok(preservation?.includes(['RP-102', 'RP-103'].map(pinText).join(' ')));
  });

  test(`${platform} final plan acceptance places the whole-plan Reviewer within final verification`, () => {
    const reference = readReference('verification.md');
    assertOccursOnce(reference, wholePlanReviewerRule);
    const acceptanceSection = reference.split('## Task acceptance and final plan acceptance\n')[1]?.split('\n<a id="')[0];
    assert.ok(acceptanceSection?.includes(`State final integration scope/timing separately. ${wholePlanReviewerRule} task commits`));
  });

  test(`${platform} handoff, planning and handoff preparation link to test scope`, () => {
    for (const name of ['handoff.md', 'planning.md', 'handoff-prep.md']) {
      assertTestScopeLink(readReference(name), name);
    }
  });

  test(`${platform} ARC references omit the project suite instruction`, () => {
    for (const name of readdirSync(references).filter(name => name.endsWith('.md'))) {
      assert.doesNotMatch(readEffectiveReference(name), /project suite/i, name);
    }
  });

  for (const role of Object.keys(profileSteps)) {
    test(`${platform} ${role} places each test-scope rule exactly once`, () => {
      assertProfileTestScope(renderAgent(profilePath(role)), role);
    });
  }

  test(`${platform} sources and rendered profiles omit the retired verification sentences`, () => {
    for (const name of ['verification.md', 'handoff-prep.md', 'planning.md']) {
      const reference = readEffectiveReference(name);
      for (const phrase of retiredPhrases) {
        assert.ok(!reference.includes(phrase), `${name} must omit ${phrase}`);
      }
    }
    for (const phrase of retiredPhrases) {
      assert.ok(!registrySource.includes(phrase), `fragment registry must omit ${phrase}`);
    }
    for (const role of profileRoles) {
      const path = profilePath(role);
      const rendered = renderAgent(path);
      for (const phrase of retiredPhrases) {
        assert.ok(!rendered.includes(phrase), `${path} rendering must omit ${phrase}`);
      }
    }
    const path = profilePath('implementer');
    const template = readAgent(path).toString();
    for (const phrase of retiredPhrases) {
      assert.ok(!template.includes(phrase), `${path} template must omit ${phrase}`);
    }
  });

  test(`${platform} sources and rendered profiles omit the retired final order phrases`, () => {
    const sources = [
      [`${platform}/skill/SKILL.md`, readAgent(`${platform}/skill/SKILL.md`).toString()],
      ...['verification.md', 'planning.md', 'handoff.md'].map(name => [name, readEffectiveReference(name)]),
      ...profileRoles.map(role => [profilePath(role), renderAgent(profilePath(role))]),
    ];
    for (const [path, source] of sources) {
      for (const phrase of retiredFinalOrderPhrases) {
        assert.ok(!source.includes(phrase), `${path} must omit ${phrase}`);
      }
    }
  });

  test(`${platform} agent templates and rendered profiles omit the project suite instruction`, () => {
    const directory = new URL(`../../${platform}/agents/`, import.meta.url);
    for (const entry of readdirSync(directory, {withFileTypes: true}).filter(entry => entry.isFile())) {
      const path = `${platform}/agents/${entry.name}`;
      assert.doesNotMatch(readAgent(path).toString(), /project suite/i, path);
      assert.doesNotMatch(renderAgent(path), /project suite/i, `rendered ${path}`);
    }
  });
}

test('cooperative lifecycle states the final Reviewer follow-up task', () => {
  for (const platform of platforms) {
    assertOccursOnce(verification(platform), pinText('RP-1005'));
    assertOccursOnce(verification(platform), pinText('RP-1006'));
  }
});
