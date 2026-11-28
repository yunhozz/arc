import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlatformRegistry} from '../../lib/runtime/platform-registry.mjs';
import * as routing from '../../lib/runtime/role-routing-config.mjs';
import {createTestRuntimeRegistry, createTestRegistries} from './fixtures/platforms/zeta.mjs';

const v1Text = `{
  "version": 1,
  "revision": "rev-1",
  "roles": {
    "arc_scouter": {
      "platform": "codex",
      "model": "gpt-5",
      "effort": "high"
    },
    "arc_planner": {
      "platform": "claude",
      "model": "opus",
      "effort": "max"
    },
    "arc_implementer": {
      "platform": "codex",
      "model": "gpt-5",
      "effort": "high"
    },
    "arc_tester": {
      "platform": "codex",
      "model": "gpt-5",
      "effort": "high"
    },
    "arc_reviewer": {
      "platform": "claude",
      "model": "opus",
      "effort": "max"
    }
  }
}
`;
const v1 = () => JSON.parse(v1Text);
const v2 = () => {
  const {revision, roles} = v1();
  for (const fields of Object.values(roles)) if (fields.platform === 'codex') fields.platform = 'zeta';
  return {version: 2, revision, platforms: ['claude', 'zeta'], roles};
};
const historical = {runtimePlatforms: createPlatformRegistry(createTestRuntimeRegistry().platforms.map(p => ({...p, anchorOrder: p.id === 'codex' ? 0 : p.id === 'claude' ? 1 : p.anchorOrder})))};
const withArchitect = ({arc_planner, ...roles}) => {
  const {arc_scouter, ...remaining} = roles;
  return {arc_scouter, arc_architect: {...arc_planner}, arc_planner, ...remaining};
};
const legacyV2 = () => JSON.parse(JSON.stringify(v2()).replace('arc_tester', 'arc_qa'));
const v4PairText = platforms => JSON.stringify({version: 4, revision: v1().revision, platforms, roles: withArchitect(v1().roles)}, null, 2) + '\n';
const opts = {runtimePlatforms: createTestRuntimeRegistry()};

test('legacy v2 arc_qa config validates as arc_tester', () => {
  const input = legacyV2();
  const config = routing.validateRoleRoutingConfig(input, opts);
  assert.deepEqual(config.roles.arc_tester, {platform: 'zeta', model: 'gpt-5', effort: 'high'});
  assert.equal(Object.hasOwn(config.roles, 'arc_qa'), false);
  assert.equal(Object.hasOwn(input.roles, 'arc_qa'), true);
  input.roles.arc_tester = input.roles.arc_qa;
  assert.throws(() => routing.validateRoleRoutingConfig(input, opts), /Invalid role routing configuration/);
});

test('rewrite stores version 4 with arc_tester', () => {
  const config = routing.parseRoleRoutingConfig(JSON.stringify(legacyV2()), opts);
  const stored = JSON.parse(routing.serializeRoleRoutingConfig(config));
  assert.equal(stored.version, 4);
  assert.deepEqual(stored.roles.arc_tester, {platform: 'zeta', model: 'gpt-5', effort: 'high'});
  assert.equal(Object.hasOwn(stored.roles, 'arc_qa'), false);
});

test('v3 routing config with arc_qa stays rejected', () => {
  const input = {...legacyV2(), version: 3};
  assert.throws(() => routing.validateRoleRoutingConfig(input, opts), /Invalid role routing configuration/);
  input.roles.arc_tester = input.roles.arc_qa;
  delete input.roles.arc_qa;
  assert.deepEqual(routing.validateRoleRoutingConfig(input, opts), {...input, roles: withArchitect(input.roles)});
});

test('historical v1 reads its implicit platforms and serializes as explicit v4', () => {
  const config = routing.parseRoleRoutingConfig(v1Text.replace('arc_tester', 'arc_qa'), historical);
  assert.deepEqual(config.platforms, ['codex', 'claude']);
  assert.equal(routing.serializeRoleRoutingConfig(config), v4PairText(['codex', 'claude']));
  assert.equal(routing.serializeRoleRoutingConfig(routing.validateRoleRoutingConfig(v1(), historical)), v4PairText(['codex', 'claude']));
});

test('v1 validation accepts omitted or explicit implicit platforms without mutating input', () => {
  const input = v1();
  const config = routing.validateRoleRoutingConfig(input, historical);
  assert.deepEqual(config, {...input, platforms: ['codex', 'claude'], roles: withArchitect(input.roles)});
  assert.equal(Object.hasOwn(input, 'platforms'), false);
  config.roles.arc_scouter.model = 'changed';
  assert.equal(input.roles.arc_scouter.model, 'gpt-5');
  assert.deepEqual(routing.validateRoleRoutingConfig({...input, platforms: ['codex', 'claude'], roles: withArchitect(input.roles)}, historical), {...input, platforms: ['codex', 'claude'], roles: withArchitect(input.roles)});
});

test('v1 rejects a participating set or role platform outside its implicit pair', () => {
  assert.throws(() => routing.validateRoleRoutingConfig({...v1(), platforms: ['claude', 'zeta']}, historical));
  const input = v1();
  input.roles.arc_scouter.platform = 'zeta';
  assert.throws(() => routing.validateRoleRoutingConfig(input, historical));
});

test('build writes v4 for codex+claude and normalizes host order and duplicates', () => {
  const roles = withArchitect(v1().roles);
  for (const fields of Object.values(roles)) fields.platform = 'codex';
  const config = routing.buildRoleRoutingConfig({revision: 'rev-1', platforms: ['claude', 'codex', 'claude'], roles});
  assert.equal(config.version, 4);
  assert.deepEqual(config.platforms, ['claude', 'codex']);
  assert.equal(Object.hasOwn(JSON.parse(routing.serializeRoleRoutingConfig(config)), 'platforms'), true);
});

test('build unions role platforms with hosts and sorts by anchorOrder for v4', () => {
  const roles = withArchitect(v2().roles);
  const config = routing.buildRoleRoutingConfig({revision: 'rev-1', platforms: ['zeta'], roles}, opts);
  assert.deepEqual(config, {...v2(), version: 4, roles});
  const three = routing.buildRoleRoutingConfig({revision: 'rev-1', platforms: ['zeta', 'codex', 'zeta'], roles}, opts);
  assert.equal(three.version, 4);
  assert.deepEqual(three.platforms, ['claude', 'codex', 'zeta']);
});

test('build can derive the participating set solely from roles', () => {
  const {revision, roles: legacyRoles} = v2();
  const roles = withArchitect(legacyRoles);
  assert.deepEqual(routing.buildRoleRoutingConfig({revision, roles}, opts), {...v2(), version: 4, roles});
});

test('build rejects unknown hosts and a participating set with fewer than two members', () => {
  assert.throws(() => routing.buildRoleRoutingConfig({revision: 'rev-1', platforms: ['missing'], roles: v1().roles}, opts));
  const roles = withArchitect(v1().roles);
  for (const fields of Object.values(roles)) fields.platform = 'codex';
  assert.throws(() => routing.buildRoleRoutingConfig({revision: 'rev-1', roles}));
});

test('v2 parses with an injected registry and validates without mutating its input', () => {
  const input = v2();
  const config = routing.parseRoleRoutingConfig(JSON.stringify(input), createTestRegistries());
  assert.deepEqual(config, {...input, roles: withArchitect(input.roles)});
  const validated = routing.validateRoleRoutingConfig(input, opts);
  validated.platforms.push('codex');
  validated.roles.arc_scouter.model = 'changed';
  assert.deepEqual(input, v2());
  assert.throws(() => routing.parseRoleRoutingConfig(JSON.stringify(input)));
});

test('v4 serializes in version, revision, platforms, roles order using v1 formatting', () => {
  const expected = v4PairText(['claude', 'zeta'])
    .replaceAll('"platform": "codex"', '"platform": "zeta"');
  for (const config of [
    routing.parseRoleRoutingConfig(expected, opts),
    routing.validateRoleRoutingConfig(v2(), opts),
    routing.buildRoleRoutingConfig({revision: 'rev-1', platforms: ['zeta', 'claude'], roles: withArchitect(v2().roles)}, opts),
  ]) assert.equal(routing.serializeRoleRoutingConfig(config), expected);
});

test('v2 with exactly codex+claude serializes as v4 with explicit sorted platforms', () => {
  const config = routing.validateRoleRoutingConfig({...v1(), version: 2, platforms: ['claude', 'codex']});
  assert.equal(config.version, 2);
  assert.equal(routing.serializeRoleRoutingConfig(config), v4PairText(['claude', 'codex']));
});

for (const [name, platforms] of [
  ['unsorted', ['zeta', 'claude']],
  ['duplicate', ['claude', 'zeta', 'zeta']],
  ['unregistered', ['claude', 'missing']],
  ['missing role platform', ['codex', 'claude']],
  ['empty', []],
  ['length one', ['zeta']],
  ['not an array', 'claude,zeta'],
  ['missing', undefined],
]) test(`v2 rejects ${name} participating platforms`, () => {
  const input = {...v2(), platforms};
  assert.throws(() => routing.validateRoleRoutingConfig(input, opts));
  assert.throws(() => routing.parseRoleRoutingConfig(JSON.stringify(input), opts));
});

test('registry pair rules accept registered zeta and reject unknown platforms or invalid values', () => {
  assert.equal(routing.validRoleValues('zeta', 'opus', 'high', opts), true);
  assert.equal(routing.validRoleValues('zeta', 'invalid model', 'high', opts), false);
  assert.equal(routing.validRoleValues('zeta', 'opus', 'ultra', opts), false);
  assert.equal(routing.validRoleValues('missing', 'opus', 'high', opts), false);
  assert.equal(routing.validRoleValues('zeta', 'opus', 'high'), false);
  assert.equal(routing.validRoleValues('codex', 'any model', 'custom'), true);
  assert.equal(routing.validRoleValues('codex', 'any model', 'custom', {runtimePlatforms: createTestRuntimeRegistry(['claude', 'zeta'])}), false);
  assert.equal(routing.validRoleValues('claude', 'opus', 'max'), true);
  for (const invalid of ['', ' space', 'space ', 'line\nbreak', '\u2028']) {
    assert.equal(routing.validRoleValues('codex', invalid, 'high'), false);
    assert.equal(routing.validRoleValues('claude', 'opus', invalid), false);
  }
});

test('v2 validates role pair rules as well as schema, revision and role completeness', () => {
  const invalidPair = v2();
  invalidPair.roles.arc_scouter.effort = 'ultra';
  const missingRole = v2();
  delete missingRole.roles.arc_tester;
  const extraRoleField = v2();
  extraRoleField.roles.arc_planner.extra = true;
  for (const input of [invalidPair, missingRole, extraRoleField, {...v2(), revision: ''}, {...v2(), extra: true}, {...v2(), version: 4}]) {
    assert.throws(() => routing.validateRoleRoutingConfig(input, opts));
  }
  assert.throws(() => routing.parseRoleRoutingConfig('{broken', opts));
});

test('v1–v3 routing configs copy arc_planner route into arc_architect', () => {
  for (const [input, options] of [[v1(), historical], [v2(), opts], [{...v2(), version: 3}, opts]]) {
    const {roles} = routing.validateRoleRoutingConfig(input, options);
    assert.deepEqual(roles.arc_architect, roles.arc_planner);
    assert.equal(Object.hasOwn(input.roles, 'arc_architect'), false);
  }
});

test('v4 routing config requires arc_architect', () => {
  assert.throws(() => routing.validateRoleRoutingConfig({...v2(), version: 4}, opts),
    /Invalid role routing configuration/);
});

test('serialize writes version 4 with six roles', () => {
  const input = routing.validateRoleRoutingConfig(v2(), opts);
  const saved = JSON.parse(routing.serializeRoleRoutingConfig(input));
  assert.equal(saved.version, 4);
  assert.deepEqual(Object.keys(saved.roles),
    ['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer']);
});
