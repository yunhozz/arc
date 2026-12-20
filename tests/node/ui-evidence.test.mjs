import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isUiRole, normalizeUiSurfaces, uiSurfaceProblems, requiredUiMaterials, uiEvidenceProblems,
  parseUiEvidenceBlock, validLeaseUi, uiSurfacesOf,
} from '../../lib/runtime/ui-evidence.mjs';

const {testerWithoutUi} = await import('../../lib/runtime/ui-evidence.mjs');

const implementer = 'arc_implementer';
const tester = 'arc_tester';
const ux = 'ui-ux-pro-max';
const browser = 'agent-browser';
const implementerEvidence = {
  "version": 1,
  "materials": {
    "ui-ux-pro-max": {
      "status": "used",
      "search": {"status": "used", "queries": ["checkout flow --design-system"]},
      "applied": [
        {"rule": "color-accessible-pairs", "change": "Raised contrast on the checkout total"}
      ]
    }
  }
};
const testerEvidence = {
  "version": 1,
  "materials": {
    "ui-ux-pro-max": {
      "status": "used",
      "checks": [
        {"item": "Keyboard focus on the checkout button", "verdict": "proven", "evidence": "evidence/focus.png"}
      ]
    },
    "agent-browser": {
      "status": "used",
      "views": [
        {"target": "/settings", "viewport": "1280x800", "verdict": "proven", "evidence": "evidence/checkout.png"}
      ]
    }
  }
};
const validate = (evidence, role = tester, surfaces = ['web']) => uiEvidenceProblems({role, surfaces, evidence});
const pairs = problems => problems.map(({field, problem}) => [field, problem]);
const unavailable = reason => ({status: 'unavailable', reason, detail: 'Blocked here'});
const ui = 'uiEvidence';
const uxPath = `${ui}.materials.${ux}`;
const browserPath = `${ui}.materials.${browser}`;

test('surfaces are unique, sorted and none is exclusive', () => {
  const input = ['terminal', 'web', 'app'];
  assert.deepEqual(normalizeUiSurfaces(input), ['web', 'app', 'terminal']);
  assert.deepEqual(input, ['terminal', 'web', 'app']);
  assert.deepEqual(normalizeUiSurfaces(['none']), ['none']);
  for (const value of [[], ['none', 'web'], ['web', 'web'], ['WEB'], 'web', null, Array(1)]) {
    assert.equal(normalizeUiSurfaces(value), null);
  }
});

test('surface problems depend on who supplied the key', () => {
  for (const role of [implementer, tester]) {
    assert.equal(isUiRole(role), true);
    assert.deepEqual(uiSurfaceProblems(role, {uiSurfaces: ['app']}), []);
    assert.deepEqual(uiSurfaceProblems(role, {}), [
      {field: 'uiSurfaces', problem: 'missing', expected: 'required for arc_implementer and arc_tester'},
    ]);
    assert.deepEqual(uiSurfaceProblems(role, {uiSurfaces: undefined}), [
      {field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] or unique values of web, app, terminal'},
    ]);
  }
  assert.equal(isUiRole('arc_reviewer'), false);
  assert.deepEqual(uiSurfaceProblems('arc_reviewer', {}), []);
  assert.deepEqual(uiSurfaceProblems('arc_reviewer', {uiSurfaces: ['none']}), [
    {field: 'uiSurfaces', problem: 'not_allowed', expected: 'arc_implementer or arc_tester only'},
  ]);
});

test('required materials follow role and surface', () => {
  for (const role of [implementer, tester]) {
    assert.deepEqual(requiredUiMaterials(role, ['none']), []);
    assert.deepEqual(requiredUiMaterials(role, ['app', 'terminal']), [ux]);
  }
  assert.deepEqual(requiredUiMaterials(tester, ['web', 'app']), [ux, browser]);
  assert.deepEqual(requiredUiMaterials(implementer, ['web']), [ux]);
});

test('evidence root and required material keys are exact', () => {
  assert.deepEqual(validate(testerEvidence), []);
  assert.deepEqual(validate(implementerEvidence, implementer), []);
  assert.deepEqual(validate({version: 1, materials: {}}, tester, ['none']), []);
  for (const [evidence, field, problem] of [
    [[], ui, 'invalid_value'],
    [{materials: testerEvidence.materials}, `${ui}.version`, 'missing'],
    [{...testerEvidence, version: 2}, `${ui}.version`, 'invalid_value'],
    [{version: 1}, `${ui}.materials`, 'missing'],
    [{version: 1, materials: []}, `${ui}.materials`, 'invalid_value'],
    [{version: 1, materials: {[ux]: testerEvidence.materials[ux]}}, browserPath, 'missing'],
    [{...testerEvidence, confidential: 1}, `${ui}.<unrecognized key>`, 'not_allowed'],
    [{...testerEvidence, materials: {...testerEvidence.materials, confidential: 1}}, `${ui}.materials.<unrecognized key>`, 'not_allowed'],
  ]) {
    assert.deepEqual(pairs(validate(evidence)), [[field, problem]]);
  }
  assert.deepEqual(pairs(validate(testerEvidence, tester, ['app'])), [[browserPath, 'not_allowed']]);
});

const searchUsed = implementerEvidence.materials[ux].search;
const applied = implementerEvidence.materials[ux].applied;
const checks = testerEvidence.materials[ux].checks;
const views = testerEvidence.materials[browser].views;
const withSearch = search => ({status: 'used', search, applied});

for (const [name, role, surfaces, id, value, required] of [
  ['implementer used', implementer, ['web'], ux, withSearch(searchUsed), ['search', 'applied']],
  ['implementer unavailable', implementer, ['web'], ux, unavailable('environment_blocked'), ['reason', 'detail']],
  ['tester UX used', tester, ['web'], ux, {status: 'used', checks}, ['checks']],
  ['tester UX unavailable', tester, ['web'], ux, unavailable('environment_blocked'), ['reason', 'detail']],
  ['browser used', tester, ['web'], browser, {status: 'used', views}, ['views']],
  ['browser substituted', tester, ['web'], browser, {status: 'substituted', tool: 'Approved tool', reason: 'program_missing', detail: 'Confirmed', views}, ['tool', 'reason', 'detail', 'views']],
  ['browser unavailable', tester, ['web'], browser, unavailable('browser_missing'), ['reason', 'detail']],
  ['search used', implementer, ['terminal'], ux, searchUsed, ['queries']],
  ['search unavailable', implementer, ['terminal'], ux, unavailable('python_missing'), ['reason', 'detail']],
  ['search not_required', implementer, ['terminal'], ux, {status: 'not_required', detail: 'Terminal only'}, ['detail']],
]) {
  test(`${name} accepts only its status keys`, () => {
    const search = name.startsWith('search ');
    const field = `${ui}.materials.${id}${search ? '.search' : ''}`;
    const check = input => {
      const evidence = structuredClone(role === tester ? testerEvidence : implementerEvidence);
      evidence.materials[id] = search ? withSearch(input) : input;
      return validate(evidence, role, surfaces);
    };
    assert.deepEqual(check(value), []);
    for (const key of ['status', ...required]) {
      const incomplete = {...value};
      delete incomplete[key];
      assert.deepEqual(pairs(check(incomplete)), [[`${field}.${key}`, 'missing']]);
    }
    const extra = check({...value, confidential: 'private input'});
    assert.deepEqual(pairs(extra), [[`${field}.<unrecognized key>`, 'not_allowed']]);
    assert.doesNotMatch(JSON.stringify(extra), /confidential|private input/);
    assert.deepEqual(pairs(check({...value, status: 'undocumented'})), [[`${field}.status`, 'not_allowed']]);
  });
}

test('unavailable and substituted reasons are scoped to the material and role', () => {
  for (const role of [implementer, tester]) {
    const evidence = {version: 1, materials: {[ux]: unavailable('environment_blocked')}};
    assert.deepEqual(validate(evidence, role, ['terminal']), []);
    for (const reason of ['python_missing', 'program_missing']) {
      evidence.materials[ux].reason = reason;
      assert.deepEqual(pairs(validate(evidence, role, ['terminal'])), [[`${uxPath}.reason`, 'invalid_value']]);
    }
  }
  for (const status of ['unavailable', 'substituted']) {
    const evidence = structuredClone(testerEvidence);
    const report = status === 'unavailable' ? unavailable('') : {status, tool: 'Approved tool', detail: 'Confirmed', views};
    evidence.materials[browser] = report;
    for (const reason of ['program_missing', 'browser_missing', 'environment_blocked']) {
      report.reason = reason;
      assert.deepEqual(validate(evidence), []);
    }
    report.reason = 'python_missing';
    assert.deepEqual(pairs(validate(evidence)), [[`${browserPath}.reason`, 'invalid_value']]);
  }
  const evidence = structuredClone(implementerEvidence);
  for (const reason of ['python_missing', 'environment_blocked']) {
    evidence.materials[ux].search = unavailable(reason);
    assert.deepEqual(validate(evidence, implementer), []);
  }
  evidence.materials[ux].search.reason = 'browser_missing';
  assert.deepEqual(pairs(validate(evidence, implementer)), [[`${uxPath}.search.reason`, 'invalid_value']]);
});

test('search not_required applies only to terminal alone', () => {
  const evidence = structuredClone(implementerEvidence);
  evidence.materials[ux].search = {status: 'not_required', detail: 'Terminal only'};
  assert.deepEqual(validate(evidence, implementer, ['terminal']), []);
  for (const surfaces of [['web'], ['app'], ['web', 'terminal']]) {
    assert.deepEqual(pairs(validate(evidence, implementer, surfaces)), [[`${uxPath}.search.status`, 'not_allowed']]);
  }
});

for (const [name, role, id, key, sample, max] of [
  ['applied', implementer, ux, 'applied', applied[0], 16],
  ['checks', tester, ux, 'checks', checks[0], 32],
  ['views', tester, browser, 'views', views[0], 32],
  ['queries', implementer, ux, 'queries', 'query', 8],
]) {
  test(`${name} enforces count and item shape`, () => {
    const evidence = structuredClone(role === tester ? testerEvidence : implementerEvidence);
    const material = evidence.materials[id];
    const list = key === 'queries' ? material.search : material;
    const field = `${ui}.materials.${id}${key === 'queries' ? '.search' : ''}.${key}`;
    for (const count of [1, max, 0, max + 1]) {
      list[key] = Array.from({length: count}, () => sample);
      assert.deepEqual(pairs(validate(evidence, role)), count === 0 || count > max ? [[field, 'out_of_range']] : []);
    }
    list[key] = {};
    assert.deepEqual(pairs(validate(evidence, role)), [[field, 'invalid_value']]);
    list[key] = [null];
    assert.deepEqual(pairs(validate(evidence, role)), [[`${field}[0]`, 'invalid_value']]);
    if (typeof sample === 'object') {
      for (const required of Object.keys(sample)) {
        const entry = {...sample};
        delete entry[required];
        list[key] = [entry];
        assert.deepEqual(pairs(validate(evidence, role)), [[`${field}[0].${required}`, 'missing']]);
      }
      list[key] = [{...sample, confidential: 1}];
      assert.deepEqual(pairs(validate(evidence, role)), [[`${field}[0].<unrecognized key>`, 'not_allowed']]);
    }
  });
}

test('viewport and verdict name the exact field and aggregate problems', () => {
  const evidence = structuredClone(testerEvidence);
  const [view] = evidence.materials[browser].views;
  const [check] = evidence.materials[ux].checks;
  for (const verdict of ['proven', 'unmet', 'unverified']) {
    check.verdict = view.verdict = verdict;
    for (const viewport of ['10x99', '99999x99999']) {
      view.viewport = viewport;
      assert.deepEqual(validate(evidence), []);
    }
  }
  for (const viewport of ['0x800', '080x800', '9x99', '123456x90', '1280X800', '1280x800\n']) {
    view.viewport = viewport;
    assert.deepEqual(pairs(validate(evidence)), [[`${browserPath}.views[0].viewport`, 'invalid_value']]);
  }
  view.verdict = check.verdict = 'unknown';
  const problems = validate(evidence);
  assert.equal(problems.length, 3);
  assert.deepEqual(problems.map(p => p.field).sort(), [
    `${browserPath}.views[0].verdict`, `${browserPath}.views[0].viewport`, `${uxPath}.checks[0].verdict`,
  ]);
  assert.ok(problems.every(p => p.problem === 'invalid_value' && typeof p.expected === 'string'));
});

test('free text counts 500 Unicode code points and rejects controls and blank content', () => {
  const evidence = structuredClone(implementerEvidence);
  const entry = evidence.materials[ux].applied[0];
  const field = `${uxPath}.applied[0].change`;
  for (const char of ['한', '😀']) {
    entry.change = char.repeat(500);
    assert.deepEqual(validate(evidence, implementer), []);
    entry.change += char;
    assert.deepEqual(pairs(validate(evidence, implementer)), [[field, 'out_of_range']]);
  }
  for (const change of ['   ', 'a\u0000b', 'a\u0085b', 1]) {
    entry.change = change;
    assert.deepEqual(pairs(validate(evidence, implementer)), [[field, 'invalid_value']]);
  }
  entry.change = '';
  assert.deepEqual(pairs(validate(evidence, implementer)), [[field, 'out_of_range']]);
});

test('total serialized UTF-8 size accepts 16384 and rejects 16385 bytes', () => {
  const evidence = structuredClone(testerEvidence);
  const entries = evidence.materials[ux].checks = Array.from({length: 16}, () => ({
    item: '한'.repeat(310), verdict: 'proven', evidence: 'e',
  }));
  const byteLength = () => Buffer.byteLength(JSON.stringify(evidence));
  for (const entry of entries.slice(0, 3)) {
    entry.evidence += 'x'.repeat(Math.min(499, 16384 - byteLength()));
  }
  assert.equal(byteLength(), 16384);
  assert.deepEqual(validate(evidence), []);
  entries.at(-1).evidence += 'x';
  assert.equal(byteLength(), 16385);
  assert.deepEqual(pairs(validate(evidence)), [[ui, 'out_of_range']]);
});

const start = '<!-- arc-ui-evidence:start -->';
const end = '<!-- arc-ui-evidence:end -->';
const block = body => `${start}\n${body}\n${end}`;
const parse = value => parseUiEvidenceBlock(Buffer.from(value));

test('CRLF blocks, trailing spaces and bare fences parse', () => {
  for (const fence of ['', '```', '```json']) {
    const body = fence ? ['', fence, '', '{"version":1}', '```', ''].join('\n') : '{"version":1}';
    const value = block(body).replaceAll('\n', '  \r\n');
    assert.deepEqual(parse(value), {evidence: {version: 1}, problems: []});
  }
});

test('the last complete pair wins using the closest start', () => {
  assert.deepEqual(parse(`${block('1')}\n${start}\n${block('2')}\n${start}\n3`), {evidence: 2, problems: []});
});

test('the start marker must be a whole line inside the last 65536 bytes', () => {
  const value = block('{}');
  const suffix = size => '\n' + 'a'.repeat(size - 1);
  assert.deepEqual(parse(value + suffix(65536 - Buffer.byteLength(value))).problems, []);
  for (const input of [value + suffix(65537 - Buffer.byteLength(value)), 'x'.repeat(65536) + value, ' ' + value, end]) {
    assert.deepEqual(pairs(parse(input).problems), [[ui, 'missing']]);
  }
});

test('broken JSON reports invalid_value without echoing its contents', () => {
  const result = parse(block('{private input'));
  assert.deepEqual(pairs(result.problems), [[ui, 'invalid_value']]);
  assert.doesNotMatch(JSON.stringify(result), /private input/);
});

test('lease UI is exact and only version 5 exposes declared UI surfaces', () => {
  const data = {surfaces: ['web', 'app'], evidence: null};
  assert.equal(validLeaseUi(tester, 'running', data), true);
  assert.deepEqual(uiSurfacesOf({version: 5, ui: data}), ['web', 'app']);
  for (const lease of [{version: 4, ui: data}, {version: 5, ui: null}, {version: 5, ui: {surfaces: ['none'], evidence: null}}]) {
    assert.equal(uiSurfacesOf(lease), null);
  }
  for (const value of [{...data, extra: true}, {surfaces: ['web']}, {...data, surfaces: ['app', 'web']}]) {
    assert.equal(validLeaseUi(tester, 'running', value), false);
  }
});

const screenlessModes = [{mode: 'task'}, {mode: 'baseline'}, {mode: 'final', finalScope: 'shard'}];
const invalidModes = [
  {}, {mode: 'x'}, {mode: 'final'}, {mode: 'final', finalScope: 'x'},
  {mode: 'task', finalScope: 'initial'}, {mode: 'baseline', finalScope: 'shard'},
  {mode: 'task', finalScope: undefined},
];

test('testerWithoutUi is true only for task, baseline and final shard testers', () => {
  for (const input of screenlessModes) assert.equal(testerWithoutUi(tester, input), true);
  for (const input of [...invalidModes, {mode: 'final', finalScope: 'initial'}, {mode: 'final', finalScope: 'recheck'},
    {get mode() { throw new Error('unreadable'); }}]) {
    assert.equal(testerWithoutUi(tester, input), false);
  }
  assert.equal(testerWithoutUi(implementer, {mode: 'task'}), false);
});

test('uiSurfaceProblems denies UI surfaces for testers that do not inspect screens', () => {
  for (const input of screenlessModes) {
    for (const surface of ['web', 'app', 'terminal']) {
      assert.deepEqual(uiSurfaceProblems(tester, {...input, uiSurfaces: [surface]}), [
        {field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] unless mode is final with finalScope initial or recheck'},
      ]);
    }
    assert.deepEqual(uiSurfaceProblems(tester, {...input, uiSurfaces: ['none']}), []);
  }
});

test('uiSurfaceProblems keeps the format row first', () => {
  assert.deepEqual(uiSurfaceProblems(tester, {mode: 'task', uiSurfaces: ['web', 'web']}), [
    {field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] or unique values of web, app, terminal'},
  ]);
});

test('uiSurfaceProblems adds no extra row when mode or finalScope is missing or invalid', () => {
  for (const input of invalidModes) {
    assert.deepEqual(uiSurfaceProblems(tester, {...input, uiSurfaces: ['web']}), []);
  }
});
