import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
const finalPlanRecheckId = 'review.final-plan-recheck';
const pinText = id => rulePins.rules.find(rule => rule.id === id).text;
const plannerFinalPlanRecheckSentence = pinText('RP-582');
const reviewerVerificationSentence = pinText('RP-583');
const reviewerFindingsSentence = pinText('RP-584');
const finalPlanRecheckSentence = pinText('RP-785');
const finalPlanRecheckSequence = ['RP-786', 'RP-785', 'RP-787'].map(pinText).join(' ');
const profileRoles = ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer'];
const wholePlanReviewerRule = pinText('RP-586');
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
    const brief = effectiveSection(platform, 'handoff-prep', '### Verification brief inputs');
    assertTestScopeLink(brief, platform);
    for (const [name, content] of [
      ['verification test scope', testScope(platform)],
      ['rendered Tester', renderPlatformProfile(platform, 'tester')],
    ]) {
      assertPhrases(content, [modeField], `${platform} ${name}`);
    }
  }
});

test('task mode forbids full regression and reverse dependency search', () => {
  for (const platform of platforms) {
    assert.ok(findParagraph(testScope(platform), '**Task mode**'), platform);
    assertOccursOnce(renderPlatformProfile(platform, 'tester'), pinText('RP-1014'));
    assertOccursOnce(renderPlatformProfile(platform, 'tester'), pinText('RP-1015'));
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
  const planningReview = "For plans, verify that each task's required checks follow [Top-level plan tasks](#top-level-plan-tasks).";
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
    for (const role of profileRoles) {
      const profile = renderPlatformProfile(platform, role);
      if (role === 'architect') assertOccursOnce(profile, pinText('RP-1013'));
      if (role === 'planner' || role === 'tester') {
        assert.ok(!profile.includes(pinText('RP-1013')), `${platform} ${role} must omit RP-1013`);
      }
    }
  }
});

test('planner and brief inputs', () => {
  for (const platform of platforms) {
    assertProfileTestScope(renderPlatformProfile(platform, 'planner'), 'planner');
    const brief = effectiveSection(platform, 'handoff-prep', '### Verification brief inputs');
    assert.ok(effectiveText(platform, 'verification').includes(modeField), platform);
    assertTestScopeLink(brief, platform);
    assert.ok(brief.includes(['RP-459', 'RP-1020', 'RP-993'].map(pinText).join(' ')), platform);
  }
});

test('final-mode results are recorded as cooperative checks', () => {
  for (const platform of platforms) {
    const section = effectiveSection(platform, 'verification', '## Verification lifecycle in the cooperative CLI');
    assertPhrases(section, ['`operation: "review"`', '`scope: "final"`'], platform);
    assertOccursOnce(section, pinText('RP-580'));
    assertOccursOnce(verification(platform), pinText('RP-983'));
    assertOccursOnce(verification(platform), pinText('RP-984'));
  }
});

test('canonical final-plan-recheck policy routes final verification failures to the final-mode Tester', () => {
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

for (const platform of platforms) {
  const references = new URL(`../../${platform}/skill/references/`, import.meta.url);
  const readReference = name => readFileSync(new URL(name, references), 'utf8');
  const profilePath = role => `${platform}/agents/arc-${role}.md`;

  test(`${platform} planner render places the final-plan-recheck sentence exactly once`, () => {
    assertOccursOnce(renderAgent(profilePath('planner')), plannerFinalPlanRecheckSentence);
    assert.ok(!renderAgent(profilePath('architect')).includes(plannerFinalPlanRecheckSentence));
  });

  test(`${platform} reviewer render places the final verification sentences exactly once`, () => {
    const reviewer = renderAgent(profilePath('reviewer'));
    assertOccursOnce(reviewer, reviewerVerificationSentence);
    assertOccursOnce(reviewer, reviewerFindingsSentence);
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

  test(`${platform} shared test scope immediately precedes risk-scaled execution`, () => {
    const lines = readReference('verification.md').split('\n');
    const riskIndex = lines.indexOf(riskAnchor);
    assert.equal(lines[riskIndex - 1], '');
    assert.ok(lines[riskIndex - 2]?.startsWith('Shared text for this section: [verification-common.md#test-scope-and-result-comparison]'));
  });

  test(`${platform} handoff-prep brief inputs cite the approved base`, () => {
    const section = effectiveSection(platform, 'handoff-prep', '### Verification brief inputs');
    assertPhrases(effectiveText(platform, 'verification'), [modeField], platform);
    assertPhrases(section, ['`mode: task`', '`mode: final`'], platform);
    assertTestScopeLink(section, platform);
  });

  test(`${platform} routes task and final Tester findings to their respective rechecks`, () => {
    const skill = readAgent(`${platform}/skill/SKILL.md`).toString();
    assertPhrases(skill, [
      'Task Tester findings remain Implementer → task Tester.',
      'final-mode Tester findings repeat Implementer → final-mode Tester recheck without a task-mode Tester',
      'corrections of final findings use a final follow-up task.',
    ], platform);
    assertPhrases(effectiveText(platform, 'commit'), [pinText('RP-293')], platform);
  });

  test(`${platform} final Reviewer starts only after final-mode Tester work concludes`, () => {
    const verification = effectiveText(platform, 'verification');
    const finalReview = ['RP-416', 'RP-417', 'RP-418'].map(pinText);
    for (const sentence of finalReview) assertOccursOnce(verification, sentence);
    assert.ok(findParagraph(testScope(platform), '**Final mode**')
      .endsWith([
        pinText('RP-415'), finalReview[0], pinText('RP-1003'), pinText('RP-1016'), ...finalReview.slice(1),
        pinText('RP-1133'),
      ].join(' ')));
  });

  test(`${platform} base verdict sentences sit in place`, () => {
    const baseline = findParagraph(testScope(platform), '**Baseline:**');
    assert.ok(baseline.includes(['RP-437', 'RP-438', 'RP-439'].map(pinText).join(' ')));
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
    assertOccursOnce(effectiveText(platform, 'verification'), wholePlanReviewerRule);
    const acceptanceSection = effectiveSection(platform, 'verification', '## Task acceptance and final plan acceptance');
    assert.ok(acceptanceSection?.includes(`State final integration scope/timing separately. ${wholePlanReviewerRule} task commits`));
  });

  test(`${platform} handoff, planning and handoff preparation link to test scope`, () => {
    assertTestScopeLink(effectiveText(platform, 'handoff'), 'handoff');
    const substeps = effectiveText(platform, 'planning').split('\n\n')
      .filter(paragraph => paragraph.startsWith('Substeps/checkboxes'));
    assert.equal(substeps.length, 1, `${platform} planning must contain one substeps paragraph`);
    assertTestScopeLink(substeps[0], 'planning');
    assert.equal([...readReference('planning.md').matchAll(testScopeLink)].length, 0, `${platform} planning.md must leave the test-scope link to the shared file`);
    assertTestScopeLink(effectiveSection(platform, 'handoff-prep', '### Verification brief inputs'), 'handoff-prep');
  });

  for (const role of Object.keys(profileSteps)) {
    test(`${platform} ${role} places each test-scope rule exactly once`, () => {
      assertProfileTestScope(renderAgent(profilePath(role)), role);
    });
  }

}

test('cooperative lifecycle states the final follow-up task', () => {
  for (const platform of platforms) {
    assertOccursOnce(verification(platform), pinText('RP-1005'));
    assertOccursOnce(verification(platform), pinText('RP-1006'));
  }
});
