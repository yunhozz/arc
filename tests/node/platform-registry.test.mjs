import test from 'node:test';
import {readAgentTemplate} from './fixtures/agent-source.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  CAPABILITY_KEYS, createPlatformRegistry, DEFAULT_PLATFORM_REGISTRY, RUNTIME_PLATFORMS,
  platformIds, getPlatform, byDisplayOrder, byAnchorOrder, isPlatformId,
  runtimeRegistryOf, standaloneProfileFile, routingProfileFile,
} from '../../lib/runtime/platform-registry.mjs';
import {resolveConfigHome, resolveLocalCli, localCliEnvironment} from '../../lib/runtime/local-cli.mjs';
import {resolveTarget, TargetConfigurationError} from '../../lib/installer/targets.mjs';
import {ZETA_RUNTIME, createTestRuntimeRegistry} from './fixtures/platforms/zeta.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

function sourceFiles(relative) {
  const root = new URL('../../' + relative + '/', import.meta.url);
  return fs.readdirSync(root, {recursive: true, withFileTypes: true})
    .filter(entry => entry.isFile())
    .map(entry => path.relative(fileURLToPath(new URL('../../', import.meta.url)), path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
}

test('AC-P1 has no platform hardcoding outside the line-scoped allowlist', () => {
  const patterns = [
    ['P1', /\[\s*(['"])(codex|claude)\1\s*,\s*(['"])(codex|claude)\3\s*\]/],
    ['P2', /\{\s*['"]?(codex|claude)['"]?\s*:[^{}\n]*,\s*['"]?(codex|claude)['"]?\s*:/],
    ['P3', /===\s*['"]codex['"]\s*\?\s*['"]toml['"]\s*:\s*['"]md['"]/],
  ];
  const runtimeAllowlist = /^(?:lib|shared\/skill)\/runtime\/(?:platform-registry\.mjs|adapters\/.*|capabilities\.mjs|role-bridge-args\.mjs|role-supervisor\.mjs|local-cli\.mjs)$/;
  const violations = [];
  for (const filename of [...sourceFiles('lib'), ...sourceFiles('shared/skill/runtime')].filter(filename => filename.endsWith('.mjs'))) {
    if (/^lib\/(?:platforms|watch)\//.test(filename) || runtimeAllowlist.test(filename)) continue;
    const lines = fs.readFileSync(new URL('../../' + filename, import.meta.url), 'utf8').split('\n');
    for (const [index, line] of lines.entries()) {
      // D-Compat / §8: v1 means exactly codex+claude; registry derivation would change the schema meaning.
      if (['lib/runtime/role-routing-config.mjs', 'shared/skill/runtime/role-routing-config.mjs', 'lib/runtime/role-bridge.mjs', 'shared/skill/runtime/role-bridge.mjs'].includes(filename)
        && line === "const v1Platforms = Object.freeze(['codex', 'claude']);") continue;
      // T1 limit table: per-platform measured values cannot be derived from the registry (spec 5.10).
      if (filename === 'lib/mcp/tools.mjs' && line.startsWith('export const OBSERVE_WAIT_LIMIT_MS = Object.freeze({')) continue;
      // Pair platforms: the spec limits pairs to these two platforms and no registry capability expresses it.
      if (['lib/runtime/pair-service.mjs', 'shared/skill/runtime/pair-service.mjs'].includes(filename)
        && line === "const PAIR_PLATFORMS = ['claude', 'codex'];") continue;
      for (const [id, pattern] of patterns) if (pattern.test(line)) violations.push(`${filename}:${index + 1} ${id}: ${line}`);
    }
  }
  assert.deepEqual(violations, [], violations.join('\n'));
});

test('AC-P1 install-verified platforms with native hooks have adapters and capabilities-map keys', () => {
  const source = fs.readFileSync(new URL('../../lib/runtime/capabilities.mjs', import.meta.url), 'utf8');
  const contracts = source.match(/const contracts = \{([\s\S]*?)\n\};/)?.[1];
  assert.ok(contracts, 'capabilities map exists');
  const keys = [...contracts.matchAll(/^\s*([a-z][a-z0-9-]*):/gm)].map(match => match[1]);
  // Phase B spec §10 / [platform.gemini]: prompt contracts and post-run detection; native hooks and Git guards are unverified.
  // Grok capability promotion spec §8 / [platform.grok] notice: observer hooks are unverified.
  const noNativeHookAdapter = new Set(['gemini', 'grok']);
  for (const id of noNativeHookAdapter) {
    assert.equal(fs.existsSync(new URL(`../../lib/runtime/adapters/${id}.mjs`, import.meta.url)), false, `${id} has no native hook adapter`);
    assert.equal(keys.includes(id), false, `${id} has no capabilities-map key`);
  }
  for (const platform of RUNTIME_PLATFORMS.filter(platform => platform.capabilities.install.state === 'verified' && !noNativeHookAdapter.has(platform.id))) {
    assert.ok(fs.statSync(new URL(`../../lib/runtime/adapters/${platform.id}.mjs`, import.meta.url)).isFile(), platform.id);
    assert.ok(keys.includes(platform.id), `${platform.id} capabilities-map key`);
  }
});

test('AC-P1 production sources never reference platform test fixtures', () => {
  const violations = [];
  for (const filename of ['lib', 'shared', 'bin', 'scripts'].flatMap(sourceFiles)) {
    if (fs.readFileSync(new URL('../../' + filename, import.meta.url)).includes(Buffer.from('fixtures/platforms'))) violations.push(filename);
  }
  assert.deepEqual(violations, []);
});

test('runtime registry exposes codex and claude with spec values', () => {
  assert.deepEqual(CAPABILITY_KEYS, ['install', 'standalone', 'compositeRole', 'compositeHost', 'bridge', 'nativeProfile', 'authProbe', 'catalog', 'watch']);
  assert.deepEqual(platformIds(), ['claude', 'codex', 'gemini', 'grok']);
  assert.deepEqual(byDisplayOrder().map(p => p.id), ['claude', 'codex', 'gemini', 'grok']);
  assert.deepEqual(byAnchorOrder().map(p => p.id), ['claude', 'codex', 'gemini', 'grok']);
  assert.equal(RUNTIME_PLATFORMS, DEFAULT_PLATFORM_REGISTRY.platforms);
  assert.equal(runtimeRegistryOf(), DEFAULT_PLATFORM_REGISTRY);
  assert.equal(getPlatform('zeta'), null);
  for (const value of ['eta', null, 1, {}, 'toString']) assert.equal(isPlatformId(value), false);
  for (const [id, label, displayOrder, anchorOrder, homeEnv, authKind, ext, standaloneName, routingName, environments] of [
    ['codex', 'Codex', 1, 1, 'CODEX_HOME', 'codex-refresh', 'toml', 'arc_planner', 'arc_routing_planner', ['codex-cli', 'codex-desktop']],
    ['claude', 'Claude', 0, 0, 'CLAUDE_CONFIG_DIR', 'cli-status-json', 'md', 'arc-planner', 'arc-routing-planner', ['claude-cli', 'claude-desktop']],
  ]) {
    const p = getPlatform(id);
    assert.equal(isPlatformId(id), true);
    assert.equal(p.label, label); assert.equal(p.displayOrder, displayOrder); assert.equal(p.anchorOrder, anchorOrder);
    assert.equal(p.home.env, homeEnv); assert.equal(p.auth.kind, authKind);
    assert.equal(p.cli.command, id); assert.equal(p.cli.supportedVersions, null);
    assert.equal(p.profile.ext, ext);
    assert.equal(p.profile.standaloneName('arc_planner'), standaloneName);
    assert.equal(p.profile.routingName('arc_planner'), routingName);
    assert.equal(standaloneProfileFile(p, 'arc_planner'), `arc-planner.${ext}`);
    assert.equal(routingProfileFile(p, 'arc_planner'), `arc-routing-planner.${ext}`);
    assert.deepEqual(p.executionEnvironments, environments);
    for (const key of CAPABILITY_KEYS) assert.deepEqual(p.capabilities[key], {state: 'verified'});
  }
});

test('createPlatformRegistry defaults capabilities to off and rejects duplicates', () => {
  const input = {...ZETA_RUNTIME, capabilities: {install: {state: 'verified'}}};
  const registry = createPlatformRegistry([input]);
  const zeta = registry.getPlatform('zeta');
  assert.deepEqual(zeta.capabilities.install, {state: 'verified'});
  for (const key of CAPABILITY_KEYS.slice(1)) assert.deepEqual(zeta.capabilities[key], {state: 'off'});
  input.capabilities.install.state = 'off';
  assert.equal(zeta.capabilities.install.state, 'verified');
  for (const value of [CAPABILITY_KEYS, registry, registry.platforms, registry.platformIds(), registry.byDisplayOrder(), registry.byAnchorOrder(), zeta, zeta.home, zeta.cli, zeta.auth, zeta.profile, zeta.routing, zeta.executionEnvironments, zeta.capabilities, zeta.capabilities.watch]) assert.equal(Object.isFrozen(value), true);
  assert.throws(() => { zeta.capabilities.watch.state = 'verified'; }, TypeError);
  for (const duplicate of [
    {...ZETA_RUNTIME, anchorOrder: 4, displayOrder: 4},
    {...ZETA_RUNTIME, id: 'other', displayOrder: 4},
    {...ZETA_RUNTIME, id: 'other', anchorOrder: 4},
  ]) assert.throws(() => createPlatformRegistry([ZETA_RUNTIME, duplicate]), Error);
  assert.deepEqual(createPlatformRegistry([]).platformIds(), []);
});

test('validatePair keeps current rules', () => {
  const codex = getPlatform('codex').routing.validatePair, claude = getPlatform('claude').routing.validatePair;
  assert.equal(codex('gpt-5.5', 'anything'), true);
  for (const [model, effort] of [['', 'x'], [' gpt', 'high'], ['gpt', ''], ['gpt', ' high'], ['gpt\n', 'high'], ['gpt', 'hi\u2028gh'], [null, 'high']]) assert.equal(codex(model, effort), false);
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) assert.equal(claude('opus', effort), true);
  assert.equal(claude('provider/model:v1@alias+test-1.0', 'max'), true);
  for (const [model, effort] of [['opus', 'minimal'], ['opus', 'MAX'], ['-opus', 'high'], ['op us', 'high'], ['opus', ''], ['', 'high']]) assert.equal(claude(model, effort), false);
});

test('test registry orders zeta after claude', () => {
  const registry = createTestRuntimeRegistry();
  assert.deepEqual(registry.platformIds(), ['claude', 'codex', 'zeta']);
  assert.deepEqual(registry.byDisplayOrder().map(p => p.id), ['claude', 'codex', 'zeta']);
  assert.deepEqual(createTestRuntimeRegistry(['zeta', 'claude', 'codex']).platformIds(), ['claude', 'codex', 'zeta']);
  assert.equal(runtimeRegistryOf({runtimePlatforms: registry}), registry);
  const zeta = registry.getPlatform('zeta');
  assert.deepEqual(zeta.capabilities.watch, {state: 'off'});
  for (const key of CAPABILITY_KEYS.slice(0, -1)) assert.deepEqual(zeta.capabilities[key], {state: 'verified'});
  const eta = createTestRuntimeRegistry(['eta']).getPlatform('eta');
  for (const key of CAPABILITY_KEYS) assert.deepEqual(eta.capabilities[key], {state: 'off'});
});

test('resolveConfigHome delegates without behavior change', () => {
  const context = {userHome: '/users/test', cwd: '/work', env: {}, hostOS: 'darwin'};
  assert.equal(resolveConfigHome('codex', context), '/users/test/.codex');
  assert.equal(resolveConfigHome('claude', context), '/users/test/.claude');
  for (const [value, want] of [['relative', '/work/relative'], ['~/custom', '/users/test/custom'], ['/custom', '/custom']]) assert.equal(resolveConfigHome('codex', {...context, env: {CODEX_HOME: value}}), want);
  assert.equal(resolveConfigHome('claude', {...context, env: {CLAUDE_CONFIG_DIR: '~/.claude'}}), '/users/test/.claude');
  for (const value of ['', 'relative', '/custom']) assert.throws(() => resolveConfigHome('claude', {...context, env: {CLAUDE_CONFIG_DIR: value}}), {message: 'CLAUDE_CONFIG_DIR must select the default ~/.claude directory'});
  for (const value of ['', 'relative', undefined]) assert.throws(() => resolveConfigHome('codex', {...context, userHome: value}), {message: 'userHome must be an absolute user directory'});
  assert.throws(() => resolveConfigHome('codex', {...context, env: null}), {message: 'env must be an environment object'});
  assert.throws(() => resolveConfigHome('codex', {...context, env: {CODEX_HOME: ''}}), {message: 'CODEX_HOME is empty or invalid'});
  assert.throws(() => resolveConfigHome('codex', {...context, cwd: 'relative', env: {CODEX_HOME: 'relative'}}), {message: 'cwd must be absolute for relative CODEX_HOME'});
  for (const value of ['/', '/users/test']) assert.throws(() => resolveConfigHome('codex', {...context, env: {CODEX_HOME: value}}), {message: 'Target home must not be the filesystem or user-home root'});
  assert.throws(() => resolveConfigHome('zeta', context), {name: 'Error', message: 'Unknown platform: zeta. Known platforms: claude, codex, gemini, grok'});
  assert.equal(resolveConfigHome('zeta', {...context, runtimePlatforms: createTestRuntimeRegistry(), env: {ZETA_HOME: '/zeta'}}), path.resolve('/zeta')); // the zeta fixture resolver uses the host path module
});

test('Codex home rejects win32 drive roots', () => {
  const {home} = getPlatform('codex');
  for (const value of ['C:\\', 'C:/']) {
    assert.throws(() => home.resolve({hostOS: 'win32', userHome: 'C:\\Users\\test', env: {CODEX_HOME: value}}), {
      message: 'Target home must not be the filesystem or user-home root',
    });
  }
});

test('F1-R5: win32 rejects the user home itself case-insensitively; POSIX comparison stays exact', () => {
  const {home} = getPlatform('codex');
  for (const value of ['C:\\Users\\test', 'c:\\users\\TEST', 'C:/USERS/test']) {
    assert.throws(() => home.resolve({hostOS: 'win32', userHome: 'C:\\Users\\test', env: {CODEX_HOME: value}}), {
      message: 'Target home must not be the filesystem or user-home root',
    });
  }
  assert.equal(home.resolve({hostOS: 'win32', userHome: 'C:\\Users\\test', env: {CODEX_HOME: 'c:\\users\\test\\.codex'}}), 'c:\\users\\test\\.codex');
  assert.equal(home.resolve({hostOS: 'darwin', userHome: '/users/test', env: {CODEX_HOME: '/users/TEST'}}), '/users/TEST');
});

test('Codex home accepts a win32 subdirectory', () => {
  const {home} = getPlatform('codex');
  const context = {hostOS: 'win32', userHome: 'C:\\Users\\test', cwd: 'C:\\work'};
  for (const [value, expected] of [
    ['C:/config', 'C:\\config'],
    ['~/config', 'C:\\Users\\test\\config'],
    ['config', 'C:\\work\\config'],
  ]) {
    assert.equal(home.resolve({...context, env: {CODEX_HOME: value}}), expected);
  }
});

test('Codex home rejects the darwin root with the existing message', () => {
  const {home} = getPlatform('codex');
  assert.throws(() => home.resolve({hostOS: 'darwin', userHome: '/users/test', env: {CODEX_HOME: '/'}}), {
    message: 'Target home must not be the filesystem or user-home root',
  });
});

test('resolveTarget lists the default platforms for an unknown id', () => {
  assert.throws(() => resolveTarget('zeta'), {
    name: TargetConfigurationError.name,
    message: 'Unknown platform: zeta. Known platforms: claude, codex, gemini, grok',
  });
});

test('resolveLocalCli uses registry for ids', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-registry-')));
  t.after(() => removeTree(root));
  const runtimePlatforms = createTestRuntimeRegistry();
  const options = {cwd: root, userHome: root, env: {PATH: root}, runtimePlatforms};
  assert.equal(resolveLocalCli('zeta', options).reason, 'cli_not_found');
  assert.equal(resolveLocalCli('eta', options).reason, 'unsupported_platform');
  assert.equal(resolveLocalCli('zeta', {...options, runtimePlatforms: undefined}).reason, 'unsupported_platform');
  // win32 resolves only .exe, .com and npm .cmd shims (C5), so the fixture command is a stand-in .exe there.
  const commandFile = path.join(root, process.platform === 'win32' ? 'zeta-command.exe' : 'zeta-command');
  fs.writeFileSync(commandFile, '#!/bin/sh\nexit 0\n', {mode: 0o700});
  const custom = createPlatformRegistry([{...ZETA_RUNTIME, cli: {command: 'zeta-command', supportedVersions: null}}]);
  const context = resolveLocalCli('zeta', {...options, runtimePlatforms: custom, env: {PATH: root, ZETA_HOME: path.join(root, 'custom')}});
  assert.equal(context.reason, undefined);
  assert.equal(context.executable, commandFile);
  assert.equal(context.configHome, path.join(root, 'custom'));
  assert.deepEqual(localCliEnvironment(context), {PATH: root, ZETA_HOME: path.join(root, 'custom')});
});

test('runtime registry imports only runtime-local modules', () => {
  const source = fs.readFileSync(new URL('../../lib/runtime/platform-registry.mjs', import.meta.url), 'utf8');
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)) assert.match(match[1], /^(?:\.\/|node:)/);
});

// Task 2: wrong registry order/reference, display sorting and format extraction regressions.
const installer = await import('../../lib/platforms/index.mjs').catch(() => ({}));
const fixtureRegistries = await import('./fixtures/platforms/zeta.mjs');

test('installer and runtime registries agree and reject mismatches', () => {
  assert.equal(typeof installer.createInstallerRegistry, 'function');
  const registry = installer.DEFAULT_INSTALLER_REGISTRY;
  assert.deepEqual(registry.platformIds(), ['claude', 'codex', 'gemini', 'grok']);
  assert.deepEqual(registry.byAnchorOrder().map(p => p.runtime.id), ['claude', 'codex', 'gemini', 'grok']);
  assert.deepEqual(registry.byDisplayOrder().map(p => p.runtime.id), ['claude', 'codex', 'gemini', 'grok']);
  for (const id of registry.platformIds()) assert.equal(registry.getPlatform(id).runtime, getPlatform(id));
  assert.equal(registry.getPlatform('missing'), null);
  assert.equal(registry.isPlatformId('toString'), false);
  assert.equal(installer.installerRegistryOf(), registry);
  const descriptors = [...registry.platforms];
  for (const invalid of [descriptors.toReversed(), descriptors.slice(1), [...descriptors, descriptors[0]], [{...descriptors[0], runtime: {...getPlatform('claude')}}, descriptors[1]]]) {
    assert.throws(() => installer.createInstallerRegistry({runtime: DEFAULT_PLATFORM_REGISTRY, descriptors: invalid}));
  }
  const injected = fixtureRegistries.createTestRegistries(['eta', 'zeta', 'claude', 'codex']);
  assert.deepEqual(injected.platforms.platformIds(), ['claude', 'codex', 'zeta', 'eta']);
  for (const id of injected.runtimePlatforms.platformIds()) assert.equal(injected.platforms.getPlatform(id).runtime, injected.runtimePlatforms.getPlatform(id));
  assert.equal(installer.installerRegistryOf(injected), injected.platforms);
});

test('mixedLabel and sort helpers use runtime display and anchor order', () => {
  assert.equal(typeof installer.mixedLabel, 'function');
  assert.equal(installer.mixedLabel(['claude', 'codex']), 'Mixed (Claude + Codex)');
  const {platforms} = fixtureRegistries.createTestRegistries();
  const ids = ['zeta', 'codex', 'claude'];
  assert.deepEqual(installer.sortByDisplay(ids, platforms), ['claude', 'codex', 'zeta']);
  assert.deepEqual(installer.sortByAnchor(ids, platforms), ['claude', 'codex', 'zeta']);
  const runtime = createPlatformRegistry(platforms.platforms.map(({runtime}) => ({...runtime, displayOrder: 2 - runtime.anchorOrder})));
  const reversed = installer.createInstallerRegistry({runtime, descriptors: runtime.platforms.map(descriptor => ({...platforms.getPlatform(descriptor.id), runtime: descriptor}))});
  assert.deepEqual(installer.sortByDisplay(ids, reversed), ['zeta', 'codex', 'claude']);
  assert.deepEqual(installer.sortByAnchor(ids, reversed), ['claude', 'codex', 'zeta']);
  assert.deepEqual(ids, ['zeta', 'codex', 'claude']);
  assert.equal(installer.platformLabel('zeta', platforms), 'Zeta');
  const unknown = 'mis\ns\u0085ing\u2028';
  const message = 'Unknown platform: missing. Known platforms: zeta, codex, claude';
  assert.throws(() => resolveConfigHome(unknown, {runtimePlatforms: runtime}), {message});
  assert.throws(() => resolveTarget(unknown, {platforms: reversed}), {message});
});

test('installer descriptors expose format and leaf-module behavior', async () => {
  assert.ok(installer.DEFAULT_INSTALLER_REGISTRY);
  const {renameCompositeProfile} = await import('../../lib/installer/role-routing.mjs');
  const {isOwnedStandaloneProfile} = await import('../../lib/installer/install-mode.mjs');
  const {renderProfiles} = await import('../../lib/models/profiles.mjs');
  const {loadModelConfig, resolveModelSettings} = await import('../../lib/models/index.mjs');
  for (const [id, ext, instruction, config, field] of [['codex', 'toml', 'AGENTS.md', 'config.toml', 'model_reasoning_effort'], ['claude', 'md', 'CLAUDE.md', 'settings.json', 'effort']]) {
    const p = installer.DEFAULT_INSTALLER_REGISTRY.getPlatform(id);
    assert.equal(p.payloadPrefix, id); assert.equal(p.instructionFile, instruction); assert.equal(p.runtimeConfigFile, config);
    assert.deepEqual(p.globalPaths, [instruction, config]); assert.equal(p.models.effortField, field);
    assert.equal(JSON.parse(fs.readFileSync(p.models.staticCatalog, 'utf8')).platform, id);
    assert.equal(typeof p.models.discover, 'function');
    const settings = resolveModelSettings(loadModelConfig(fs.readFileSync(new URL(`../../${id}/skill/models.toml`, import.meta.url)), id));
    const inputs = Object.fromEntries(Object.keys(settings.roles).map(role => [`${role.replace('_', '-')}.${ext}`, readAgentTemplate(id, `${role.replace('_', '-')}.${ext}`)]));
    for (const eol of ['\n', '\r\n']) {
      const normalized = Object.fromEntries(Object.entries(inputs).map(([name, bytes]) => [name, Buffer.from(bytes.toString().replace(/\r?\n/g, eol))]));
      const rendered = renderProfiles(normalized, settings);
      for (const [role, setting] of Object.entries(settings.roles)) {
        const name = `${role.replace('_', '-')}.${ext}`, bytes = normalized[name];
        assert.deepEqual(p.profiles.render(bytes.toString(), role, setting), rendered.get(name));
        assert.equal(p.profiles.isOwnedStandalone(bytes, role), true);
        const ownershipMarker = '[ARC role policy: contract begin]';
        assert.ok(bytes.toString().includes(ownershipMarker));
        assert.equal(p.profiles.isOwnedStandalone(Buffer.from(bytes.toString().replace(ownershipMarker, '')), role), false);
      }
    }
    const line = 'ARC routing revision: `rev-1`. Write `arc-routing rev: rev-1` as the first line of your final report.';
    const source = id === 'codex' ? 'name = "arc_planner" # keep\r\ndescription = "Plan" # note\r\ndeveloper_instructions = """\r\nbody\r\n"""\r\n' : '---\r\nname: arc-planner\r\ndescription: Plan\r\n---\r\nbody\r\n';
    const expected = id === 'codex' ? `name = "arc_routing_planner" # keep\r\ndescription = "Plan [arc-routing rev rev-1]" # note\r\ndeveloper_instructions = """\r\n${line}\r\n\r\nbody\r\n"""\r\n` : `---\r\nname: arc-routing-planner\r\ndescription: Plan [arc-routing rev rev-1]\r\n---\r\n\r\n${line}\r\nbody\r\n`;
    assert.deepEqual(p.profiles.renameForRouting(Buffer.from(source), 'arc_planner', 'rev-1'), Buffer.from(expected));
    assert.deepEqual(renameCompositeProfile(Buffer.from(source), id, 'arc_planner', 'rev-1'), Buffer.from(expected));
    assert.throws(() => p.profiles.renameForRouting(Buffer.from(source), 'arc_planner', 'bad revision'), {name: 'TargetConfigurationError', message: 'Composite revision cannot be tagged'});
    assert.throws(() => p.profiles.renameForRouting(Buffer.from(source.replace('description', 'other')), 'arc_planner', 'rev-1'), {name: 'TargetConfigurationError', message: 'Composite revision cannot be tagged'});
    if (id === 'codex') assert.throws(() => p.profiles.renameForRouting(Buffer.from('name = "arc_planner"\ndescription = "Plan"\ndeveloper_instructions = "body"\n'), 'arc_planner', 'rev-1'), {name: 'TargetConfigurationError', message: 'Composite revision cannot be tagged'});
    if (id !== 'codex') assert.throws(() => p.profiles.renameForRouting(Buffer.from('---\r\nname: arc-planner\r\ndescription: Plan\r\nbody\r\n'), 'arc_planner', 'rev-1'), {name: 'TargetConfigurationError', message: 'Composite revision cannot be tagged'});
    assert.equal(p.runtimeConfig.readConcurrency(null), null);
    const out = p.runtimeConfig.renderConcurrency(null, 3);
    assert.equal(p.runtimeConfig.readConcurrency(out.content), 3);
    assert.deepEqual(p.runtimeConfig.renderConcurrency(out.content, 3), {content: out.content, action: 'unchanged'});
    assert.equal(p.runtimeConfig.extraRender === null, id === 'claude');
    assert.deepEqual(p.isolationEnv('/work'), id === 'codex' ? {CODEX_HOME: path.join('/work', 'codex-runtime')} : {});
  }
  assert.equal(isOwnedStandaloneProfile(Buffer.from(''), 'missing', 'arc_planner'), false);
  const zeta = fixtureRegistries.createTestRegistries().platforms.getPlatform('zeta');
  assert.equal(zeta.models.discover, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(zeta.models.staticCatalog, 'utf8')), {platform: 'zeta', pairs: [{model: 'zeta-model', effort: 'high'}]});
});

test('format and leaf modules do not import lib/platforms', () => {
  const files = ['lib/models/profiles.mjs', 'lib/models/codex-catalog.mjs', 'lib/models/catalog-anthropic.mjs', 'lib/installer/runtime-config.mjs', 'lib/installer/global-config.mjs', 'lib/platforms/formats/toml.mjs', 'lib/platforms/formats/markdown.mjs'];
  for (const filename of files) {
    assert.equal(fs.existsSync(new URL('../../' + filename, import.meta.url)), true, filename);
    const source = fs.readFileSync(new URL('../../' + filename, import.meta.url), 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)) {
      if (match[1].startsWith('node:')) continue;
      const resolved = new URL(match[1], new URL('../../' + filename, import.meta.url));
      assert.equal(resolved.pathname.includes('/lib/platforms/'), false, `${filename}: ${match[1]}`);
    }
  }
});

test('effortField comes from runtime registry', async () => {
  const {effortField, platformOf} = await import('../../lib/models/config.mjs');
  for (const [id, field] of [['codex', 'model_reasoning_effort'], ['claude', 'effort']]) {
    assert.equal(getPlatform(id).models?.effortField, field);
    assert.equal(installer.DEFAULT_INSTALLER_REGISTRY.getPlatform(id).models.effortField, getPlatform(id).models.effortField);
    assert.equal(effortField(id), field);
    assert.equal(platformOf({platform: id, version: 3}), id);
    assert.equal(platformOf({platform: id, version: 5}), id);
  }
  const injected = fixtureRegistries.createTestRegistries(['claude', 'codex', 'zeta', 'eta']);
  for (const id of ['zeta', 'eta']) {
    assert.equal(injected.runtimePlatforms.getPlatform(id).models?.effortField, 'effort');
    assert.equal(injected.platforms.getPlatform(id).models.effortField, injected.runtimePlatforms.getPlatform(id).models.effortField);
  }
  assert.throws(() => effortField('missing'), {message: 'Unknown model platform'});
  assert.throws(() => platformOf({platform: 'missing', version: 3}), {message: 'Unsupported model schema version'});
  const visited = new Set();
  function walk(url) {
    if (visited.has(url.href)) return;
    visited.add(url.href);
    const source = fs.readFileSync(url, 'utf8');
    for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"]([^'"]+)['"]/g)) {
      if (!match[1].startsWith('.')) continue;
      const dependency = new URL(match[1], url);
      assert.equal(dependency.pathname.includes('/lib/platforms/'), false, `${url.pathname}: ${match[1]}`);
      if (/\.(?:mjs|js)$/.test(dependency.pathname)) walk(dependency);
    }
  }
  walk(new URL('../../lib/models/config.mjs', import.meta.url));
});

test('bridge implementations cover every bridge-verified platform', async () => {
  const bridge = await import('../../lib/runtime/role-bridge-args.mjs');
  const supervisor = await import('../../lib/runtime/role-supervisor.mjs');
  for (const ids of [bridge.BRIDGE_PLATFORM_IDS, supervisor.SUPERVISOR_PLATFORM_IDS]) {
    assert.ok(Array.isArray(ids), 'bridge implementation ids are exported');
    assert.equal(Object.isFrozen(ids), true);
    for (const platform of RUNTIME_PLATFORMS.filter(p => p.capabilities.bridge.state === 'verified')) assert.ok(ids.includes(platform.id), platform.id);
  }
  assert.throws(() => bridge.parseCompositeProfile('eta', ''), {message: 'Invalid composite profile: unknown platform'});
  assert.throws(() => bridge.buildBridgeArgs('eta', {}), {message: 'Invalid composite profile: unknown platform'});
});

test('lease hostPlatform accepts only registered ids', async () => {
  const {validateLease} = await import('../../lib/runtime/role-dispatch-store.mjs');
  const lease = {
    version: 1, dispatchId: 'd1', workflowId: 'wf-1', taskId: 'T1', requestId: 'req-d1', role: 'arc_tester', route: 'bridge',
    hostPlatform: 'codex', executionEnvironment: 'codex-cli', revision: 'rev-1', profileHash: null, argsDigest: null,
    state: 'reserved', supervisor: null, child: null, sessionId: null, timeoutMinutes: 30, claims: null, reasons: [],
    allowedPaths: [], resultPath: null, segment: 0, nativeAgentId: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  assert.equal(validateLease(lease).hostPlatform, 'codex');
  assert.throws(() => validateLease({...lease, hostPlatform: 'eta'}), {message: 'Invalid lease values'});
});

test('environmentOf uses registry environments', async () => {
  const {routingStatus} = await import('../../lib/runtime/role-routing.mjs');
  const mismatch = await routingStatus({context: {hostPlatform: 'codex', executionEnvironment: 'claude-cli'}});
  assert.equal(mismatch.decision, 'deny');
  const runtimePlatforms = createPlatformRegistry([{...getPlatform('codex'), executionEnvironments: ['custom-cli']}]);
  const accepted = await routingStatus({context: {hostPlatform: 'codex', executionEnvironment: 'custom-cli', runtimePlatforms}});
  assert.equal(accepted.executionEnvironment, 'custom-cli');
  assert.equal(accepted.decision, 'hold');
  const removed = await routingStatus({context: {hostPlatform: 'codex', executionEnvironment: 'codex-cli', runtimePlatforms}});
  assert.equal(removed.decision, 'deny');
  const injected = await routingStatus({context: {hostPlatform: 'eta', executionEnvironment: 'zeta-cli', runtimePlatforms: createTestRuntimeRegistry(['eta'])}});
  assert.equal(injected.hostPlatform, 'eta');
  assert.equal(injected.executionEnvironment, 'zeta-cli');
  assert.equal(injected.decision, 'hold');
});
