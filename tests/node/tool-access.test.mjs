import assert from 'node:assert/strict';
import {lstat, mkdir, mkdtemp, readFile, realpath, rmdir, stat, symlink, unlink, writeFile} from 'node:fs/promises';
import fs from 'node:fs/promises';
import {realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {hostPath} from './fixtures/host-path.mjs';
import {removeTree} from './fixtures/remove-tree.mjs';

const moduleUrl = new URL('../../lib/runtime/tool-access.mjs', import.meta.url);
const toolAccess = async () => {
  const module = await import(moduleUrl).catch(error => {
    if (error.code !== 'ERR_MODULE_NOT_FOUND' || error.url !== moduleUrl.href) throw error;
    assert.fail('tool-access request contract is missing');
  });
  return module;
};
const request = (overrides = {}) => ({network: null, domains: [], unixSockets: [], paths: [], services: [], envPresets: [], ...overrides});
const tester = 'arc_tester';
const impl = 'arc_implementer';

test('toolchain default DEFAULT_TOOL_ACCESS is a frozen loopback-only grant valid for Implementer and Tester', async () => {
  const {DEFAULT_TOOL_ACCESS, validateToolAccess} = await toolAccess();
  assert.deepEqual(DEFAULT_TOOL_ACCESS, request({network: 'loopback'}));
  assert.ok(Object.isFrozen(DEFAULT_TOOL_ACCESS));
  for (const value of Object.values(DEFAULT_TOOL_ACCESS)) {
    if (Array.isArray(value)) assert.ok(Object.isFrozen(value));
  }
  assert.deepEqual(validateToolAccess(impl, DEFAULT_TOOL_ACCESS), DEFAULT_TOOL_ACCESS);
  assert.deepEqual(validateToolAccess(tester, DEFAULT_TOOL_ACCESS), DEFAULT_TOOL_ACCESS);
});

test('toolchain default defaultToolAccess applies to bridge Implementer and Tester', async () => {
  const {DEFAULT_TOOL_ACCESS, defaultToolAccess} = await toolAccess();
  assert.equal(typeof defaultToolAccess, 'function');
  for (const role of [impl, tester]) {
    assert.deepEqual(defaultToolAccess({role, route: 'bridge'}), {access: DEFAULT_TOOL_ACCESS});
    assert.deepEqual(defaultToolAccess({role, route: 'native'}), {reason: 'route_native'});
  }
  assert.deepEqual(defaultToolAccess({role: 'arc_reviewer', route: 'bridge'}), {reason: 'role_excluded'});
});

test('default tester access gates by platform', async () => {
  const {DEFAULT_TOOL_ACCESS, toolAccessReasons} = await toolAccess();
  assert.ok(DEFAULT_TOOL_ACCESS);
  const evaluate = platform => toolAccessReasons({
    platform, role: tester, route: 'bridge', toolAccess: DEFAULT_TOOL_ACCESS,
  });
  assert.deepEqual(evaluate('claude'), {reasons: [], conditions: []});
  const codex = evaluate('codex');
  assert.deepEqual(codex.reasons, []);
  assert.ok(codex.conditions.some(({mechanism}) => mechanism === 'codexProfile'));
  for (const platform of ['gemini', 'grok']) {
    assert.deepEqual(evaluate(platform).reasons, ['permission_scope_unverified'], platform);
  }
});

test('toolchain default defaultEnvPresetCandidates filters excluded and gated presets', async () => {
  const {defaultEnvPresetCandidates, TOOL_ACCESS_GATES, TOOL_ENV_PRESET_MARKERS} = await toolAccess();
  const markers = Object.entries(TOOL_ENV_PRESET_MARKERS).flatMap(([envPreset, paths]) =>
    (envPreset === 'dotnet' ? ['App.csproj'] : [...paths]).map(path => ({path, envPreset})));
  const expected = ['bundler', 'cargo', 'deno', 'go', 'gradle', 'maven', 'pnpm', 'poetry', 'uv'];
  const policy = {toolAccessGates: {...TOOL_ACCESS_GATES, 'env.go': {codex: 'held', claude: 'held'}}};
  for (const platform of ['codex', 'claude']) {
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, hostOs: 'darwin'}), expected);
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, policy, hostOs: 'darwin'}),
      ['bundler', 'cargo', 'deno', 'gradle', 'maven', 'pnpm', 'poetry', 'uv']);
  }
  for (const platform of ['grok', 'gemini']) {
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, hostOs: 'darwin'}), []);
  }
  assert.deepEqual(defaultEnvPresetCandidates({platform: 'codex', markers: [], hostOs: 'darwin'}), []);
});

test('toolchain default DEFAULT_EXCLUDED_ENV_PRESETS is frozen dotnet only', async () => {
  const {DEFAULT_EXCLUDED_ENV_PRESETS, REQUESTABLE_ENV_PRESETS} = await toolAccess();
  assert.deepEqual(DEFAULT_EXCLUDED_ENV_PRESETS, ['dotnet']);
  assert.ok(Object.isFrozen(DEFAULT_EXCLUDED_ENV_PRESETS));
  for (const preset of DEFAULT_EXCLUDED_ENV_PRESETS) assert.ok(REQUESTABLE_ENV_PRESETS.includes(preset));
});

test('toolchain default marker presets render without duplicate env keys', async () => {
  const {ALWAYS_ENV_PRESETS, TOOL_ENV_PRESETS, renderEnv} = await toolAccess();
  const presets = [...ALWAYS_ENV_PRESETS, 'bundler', 'cargo', 'deno', 'go', 'gradle', 'maven', 'pnpm', 'poetry', 'uv'];
  const entries = renderEnv(presets, '/s', {
    gradle: '/h/gradle', m2: '/h/m2', cargo: '/h/cargo', nuget: '/h/nuget', corepack: '/h/corepack',
    'poetry-venvs': '/h/pv', deno: '/h/deno',
  });
  assert.equal(entries.length, presets.reduce((sum, preset) => sum + Object.keys(TOOL_ENV_PRESETS[preset]).length, 0));
});

test('toolchain default suggestion over a preset-bearing base leaves only dotnet', async () => {
  const {DEFAULT_TOOL_ACCESS, suggestToolAccess} = await toolAccess();
  const suggestion = suggestToolAccess({
    platform: 'codex',
    baseAccess: {...DEFAULT_TOOL_ACCESS, envPresets: ['go', 'uv']},
    markers: [{path: 'go.mod', envPreset: 'go'}, {path: 'uv.lock', envPreset: 'uv'}, {path: 'App.csproj', envPreset: 'dotnet'}],
    hostOs: 'darwin',
  });
  assert.deepEqual(suggestion.missingEnvPresets, ['dotnet']);
  assert.deepEqual(suggestion.toolAccess.envPresets, ['dotnet', 'go', 'uv']);
  assert.equal(suggestion.toolAccess.network, 'loopback');
});

test('toolAccess requires exactly the six keys', async () => {
  const {validateToolAccess, TOOL_ACCESS_KEYS} = await toolAccess();
  const {network, ...otherKeys} = request();
  assert.equal(validateToolAccess(tester, otherKeys), null);
  assert.equal(validateToolAccess(tester, request({extra: true})), null);
  assert.deepEqual(Object.keys(validateToolAccess(tester, {...otherKeys, network})), TOOL_ACCESS_KEYS);
});

test('array elements must be unique strings and are normalized by name', async () => {
  const {validateToolAccess} = await toolAccess();
  const input = request({envPresets: ['polling', 'ci']});
  assert.deepEqual(validateToolAccess(tester, input).envPresets, ['ci', 'polling']);
  assert.deepEqual(input.envPresets, ['polling', 'ci']);
  for (const envPresets of [['ci', 'ci'], [1], Array(1)]) {
    assert.equal(validateToolAccess(tester, request({envPresets})), null);
  }
});

test('role table', async () => {
  const {validateToolAccess} = await toolAccess();
  for (const [role, overrides, allowed] of [
    ['arc_scouter', {}, false], ['arc_architect', {}, false],
  ['arc_planner', {}, false], ['arc_reviewer', {}, false],
    [impl, {network: 'domains', domains: ['example.com']}, false],
    [impl, {network: 'loopback'}, true], [impl, {services: ['browser-cdp']}, false],
    [tester, {services: ['browser-cdp']}, true], [tester, {envPresets: ['base']}, false],
    [tester, {envPresets: ['caches']}, false], [tester, {paths: ['x']}, false], [tester, {unixSockets: ['x']}, false],
  ]) assert.equal(validateToolAccess(role, request(overrides)) !== null, allowed, JSON.stringify([role, overrides]));
});

test('domains accept/reject table', async () => {
  const {isValidDomain, validateToolAccess} = await toolAccess();
  for (const name of ['Example.com', 'example.com.', 'a..b.com', '[::1]', '127.0.0.1', 'localhost', 'foo.localhost',
    'foo.local', 'foo.internal', 'x.home.arpa', 'https://a.com', 'a.com:443', '*.a.com', 'example.com\n', 'x.xn--', 'a.b1']) {
    assert.equal(isValidDomain(name), false, JSON.stringify(name));
    assert.equal(validateToolAccess(tester, request({network: 'domains', domains: [name]})), null, JSON.stringify(name));
  }
  const punycode = 'xn--p1ai.xn--p1ai';
  assert.equal(isValidDomain(punycode), true);
  assert.ok(validateToolAccess(tester, request({network: 'domains', domains: [punycode]})));
  assert.equal(validateToolAccess(tester, request({network: 'loopback', domains: ['a.com']})), null);
  assert.equal(validateToolAccess(tester, request({network: 'domains'})), null);
  const domains = Array.from({length: 16}, (_, i) => `domain${i}.com`);
  for (const name of domains) assert.equal(isValidDomain(name), true, name);
  assert.ok(validateToolAccess(tester, request({network: 'domains', domains})));
  assert.equal(validateToolAccess(tester, request({network: 'domains', domains: [...domains, 'last.com']})), null);
});

test('effective network rises to loopback when services are requested', async () => {
  const {effectiveGrants} = await toolAccess();
  const grants = effectiveGrants('codex', tester, request({services: ['browser-cdp'], envPresets: ['ci']}));
  assert.equal(grants.network, 'loopback');
  assert.deepEqual(grants.mechanisms, [
    'scratch', 'env.base', 'env.caches', 'env.ci', 'codexProfile', 'network.loopback', 'unixSockets.scratch', 'service.browser-cdp',
  ]);
});

test('gate states map to reasons', async () => {
  const {toolAccessReasons} = await toolAccess();
  const pass = {codex: 'pass'};
  const gates = {'scratch': pass, 'env.base': pass, 'env.caches': pass, 'codexProfile': pass, 'unixSockets.scratch': pass};
  const reasons = (toolAccessGates, network = 'full') => toolAccessReasons({
    platform: 'codex', role: tester, route: 'bridge', toolAccess: request({network}), policy: {toolAccessGates}, hostOs: 'darwin',
  });
  assert.deepEqual(reasons({...gates, 'network.full': pass}), {reasons: [], conditions: []});
  for (const toolAccessGates of [gates, {...gates, 'network.full': {codex: 'held'}}]) {
    assert.deepEqual(reasons(toolAccessGates), {reasons: ['permission_scope_unverified'], conditions: []});
  }
  assert.deepEqual(reasons({...gates, codexProfile: {codex: 'conditional'}, 'network.loopback': pass}, 'loopback'), {
    reasons: [], conditions: [{mechanism: 'codexProfile', condition: 'profile mode requires worktree .git and .codex read entries (verified by MI-1/MI-3)'}],
  });
});

test('initial gates hold full on every platform and any toolAccess on grok and gemini', async () => {
  const {toolAccessReasons} = await toolAccess();
  for (const [platform, network] of [['codex', 'full'], ['claude', 'full'], ['grok', null], ['gemini', null]]) {
    assert.deepEqual(toolAccessReasons({platform, role: tester, route: 'bridge', toolAccess: request({network}), hostOs: 'darwin'}),
      {reasons: ['permission_scope_unverified'], conditions: []}, platform);
  }
});

const chromium = 'browser-playwright-chromium';
const chromiumMechanism = `service.${chromium}`;
const nativeClientCondition = 'only the browser process is isolated; the native Tester client runs outside any ARC sandbox (Claude: host Bash; Codex: each browser command needs escalation approval, otherwise report an environment constraint (host only))';

test('native toolAccessReasons allows only the exact chromium request', async () => {
  const {toolAccessReasons, TOOL_ACCESS_CONDITIONS, NATIVE_CLIENT_CONDITION, NATIVE_HOST_SERVICE_ACCESS} = await toolAccess();
  const access = request({services: [chromium]});
  for (const platform of ['claude', 'codex', 'grok', 'gemini']) {
    const result = toolAccessReasons({platform, role: tester, route: 'native', toolAccess: access});
    const condition = TOOL_ACCESS_CONDITIONS[chromiumMechanism][platform];
    assert.deepEqual(result, ['claude', 'codex'].includes(platform) ? {
      reasons: [],
      conditions: [
        {mechanism: chromiumMechanism, condition},
        {mechanism: 'route.native', condition: nativeClientCondition},
      ],
    } : {reasons: ['permission_scope_unverified'], conditions: []}, platform);
  }
  assert.equal(NATIVE_CLIENT_CONDITION, nativeClientCondition);
  assert.deepEqual(NATIVE_HOST_SERVICE_ACCESS, access);
});

test('native toolAccessReasons rejects every other request', async () => {
  const {toolAccessReasons} = await toolAccess();
  const context = {platform: 'codex', role: tester, route: 'native'};
  assert.deepEqual(toolAccessReasons(context), {reasons: [], conditions: []});
  for (const access of [
    request({network: 'loopback', services: [chromium]}),
    request(),
    request({services: [chromium], envPresets: ['ci']}),
    request({services: ['browser-cdp']}),
    request({services: ['browser-playwright-firefox']}),
    request({services: [chromium, 'browser-cdp']}),
    request({network: 'domains', domains: ['example.com']}),
  ]) {
    assert.deepEqual(toolAccessReasons({...context, toolAccess: access}),
      {reasons: ['permission_scope_unverified'], conditions: []}, JSON.stringify(access));
  }
  for (const access of [{}, request({network: 'domains'})]) {
    assert.deepEqual(toolAccessReasons({...context, toolAccess: access}), {reasons: ['invalid_request'], conditions: []});
  }
});

test('native toolAccessPreflight runs only checkHostServices', async () => {
  const {toolAccessPreflight} = await toolAccess();
  const {PLAYWRIGHT_MEASURED_VERSION} = await import('../../lib/runtime/host-service.mjs');
  for (const platform of ['codex', 'claude']) {
    const context = {
      platform, role: tester,
      grants: {mechanisms: ['codexProfile'], paths: ['missing'], services: [chromium]},
      userHome: '/fixture/user-home',
      io: {platform: 'darwin', access: async () => {}, resolveGlobalPlaywright: () => ({version: PLAYWRIGHT_MEASURED_VERSION})},
    };
    assert.deepEqual(await toolAccessPreflight({...context, route: 'bridge'}),
      {reason: 'permission_scope_unverified', unavailable: []}, platform);
    assert.equal(await toolAccessPreflight({...context, route: 'native'}), null, platform);
  }
});

test('nativeScratchFor and protectedWriteOverlap', async t => {
  const {buildToolContext, nativeScratchFor, protectedWriteOverlap} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  assert.equal(nativeScratchFor(dispatchId, 'darwin'), '/private/tmp/arc-native-12345678');
  const forbidden = {write: [{path: '/fixture/protected', kind: 'dir'}]};
  assert.equal(protectedWriteOverlap(forbidden, '/fixture/protected/subdir'), true);
  assert.equal(protectedWriteOverlap(forbidden, '/fixture'), true);
  assert.equal(protectedWriteOverlap(forbidden, '/fixture/protected-other'), false);
  assert.throws(() => buildToolContext({
    platform: 'codex', role: tester, dispatchId, toolAccess: request({services: [chromium]}),
    userHome: '/fixture/user-home', worktree: '/fixture/worktree',
    // buildToolContext derives the host directory from the running OS; linux uses the verified temp root and uid.
    homes: {codex: process.platform === 'linux'
      ? `${realpathSync(tmpdir())}/arc-host-${process.geteuid()}-12345678/protected`
      : '/private/tmp/arc-host-12345678/protected'},
  }), {message: 'Host service directory overlaps a protected path', reasonCode: 'permission_scope_unverified'});
});

test('always-on grants apply only where scratch and env.base/env.caches pass', async () => {
  const {effectiveGrants, toolAccessPreflight} = await toolAccess();
  for (const platform of ['grok', 'gemini']) assert.equal(effectiveGrants(platform, tester, null), null);
  for (const platform of ['codex', 'claude']) {
    assert.equal(effectiveGrants(platform, 'arc_scouter', null), null);
    const grants = effectiveGrants(platform, tester, null, 'darwin');
    assert.deepEqual(grants.envPresets, ['base', 'caches']);
    assert.deepEqual(grants.mechanisms, ['scratch', 'env.base', 'env.caches']);
    assert.equal(await toolAccessPreflight({platform, role: tester, grants}), null);
  }
});

test('Claude domains stays conditional with the measured read denials', async () => {
  const {toolAccessReasons} = await toolAccess();
  assert.deepEqual(toolAccessReasons({platform: 'claude', role: tester, route: 'bridge',
    toolAccess: request({network: 'domains', domains: ['example.com']}), hostOs: 'darwin'}), {
    reasons: [], conditions: [{mechanism: 'network.domains',
      condition: 'tools that ignore the network proxy (for example npm) fail (B2); Read tool denial verified by MI-7, directory denyRead by MI-9'}],
  });
});

test('host service preflight receives userHome for the chromium bundle check', async () => {
  const {toolAccessPreflight} = await toolAccess();
  const {PLAYWRIGHT_CHROMIUM_EXECUTABLE, PLAYWRIGHT_MEASURED_VERSION} =
    await import('../../lib/runtime/host-service.mjs');
  const userHome = '/fixture/user-home';
  const bundle = path.join(userHome, 'Library/Caches/ms-playwright', PLAYWRIGHT_CHROMIUM_EXECUTABLE);
  const accessed = [];
  const context = {
    platform: 'codex',
    grants: {mechanisms: [], services: ['browser-playwright-chromium']},
    userHome,
    io: {
      platform: 'darwin',
      access: async filename => { accessed.push(filename); },
      resolveGlobalPlaywright: () => ({version: PLAYWRIGHT_MEASURED_VERSION}),
    },
  };
  assert.equal(await toolAccessPreflight(context), null);
  assert.ok(accessed.includes(bundle));
  context.io.access = async filename => {
    if (filename === bundle) throw Object.assign(Error('bundle is missing'), {code: 'ENOENT'});
  };
  assert.deepEqual(await toolAccessPreflight(context), {
    reason: 'permission_scope_unverified',
    unavailable: [{mechanism: 'service.browser-playwright-chromium', problem: 'browser_missing'}],
  });
});

test('toolAccessPreflight passes host service details unchanged', async () => {
  const {toolAccessPreflight} = await toolAccess();
  const result = await toolAccessPreflight({
    platform: 'codex',
    grants: {mechanisms: [], services: ['browser-playwright-chromium']},
    userHome: '/fixture/user-home',
    io: {platform: 'darwin', resolveGlobalPlaywright: () => null},
  });
  assert.deepEqual(result, {
    reason: 'permission_scope_unverified',
    unavailable: [{mechanism: 'service.browser-playwright-chromium', problem: 'playwright_missing'}],
  });
});

test('Claude allowWrite preflight holds an unresolved path grant', async () => {
  const {toolAccessPreflight} = await toolAccess();
  const context = {platform: 'claude', role: tester, grants: {paths: ['missing']}};
  assert.deepEqual(await toolAccessPreflight(context), {reason: 'permission_scope_unverified', unavailable: []});
});

test('Claude allowWrite preflight requires a real directory for each registered path', async t => {
  const {toolAccessPreflight} = await toolAccess();
  const root = await mkdtemp(path.join(tmpdir(), 'arc-claude-allow-write-'));
  const toolPaths = {
    directory: path.join(root, 'directory'),
    file: path.join(root, 'file'),
    missing: path.join(root, 'missing'),
    link: path.join(root, 'link'),
  };
  await mkdir(toolPaths.directory);
  await writeFile(toolPaths.file, 'fixture');
  await symlink(toolPaths.directory, toolPaths.link, 'dir');
  t.after(async () => {
    await unlink(toolPaths.link);
    await unlink(toolPaths.file);
    await rmdir(toolPaths.directory);
    await rmdir(root);
  });
  for (const id of ['directory', 'file', 'missing', 'link']) {
    await t.test(id, async () => {
      const context = {platform: 'claude', role: tester, grants: {paths: [id]}, io: {lstat}};
      assert.deepEqual(await toolAccessPreflight(context, {toolPaths}),
        id === 'directory' ? null : {reason: 'permission_scope_unverified', unavailable: []});
    });
  }
});

test('env preset data has no shared keys and valid names', async () => {
  const {TOOL_ENV_PRESETS} = await toolAccess();
  const keys = new Set();
  assert.deepEqual(Object.keys(TOOL_ENV_PRESETS).sort(),
    ['base', 'bundler', 'caches', 'cargo', 'ci', 'daemon-off', 'deno', 'dotnet', 'go', 'gradle', 'maven', 'pnpm', 'poetry', 'polling', 'uv']);
  for (const values of Object.values(TOOL_ENV_PRESETS)) {
    assert.ok(Object.isFrozen(values));
    for (const key of Object.keys(values)) {
      assert.match(key, /^[A-Za-z_][A-Za-z0-9_]*$/);
      assert.equal(keys.has(key), false, key);
      keys.add(key);
    }
  }
});

test('requestable env presets include toolchain presets in order', async () => {
  const {ALWAYS_ENV_PRESETS, REQUESTABLE_ENV_PRESETS} = await toolAccess();
  assert.deepEqual(REQUESTABLE_ENV_PRESETS, ['bundler', 'cargo', 'ci', 'daemon-off', 'deno', 'dotnet', 'go', 'gradle', 'maven', 'pnpm', 'poetry', 'polling', 'uv']);
  assert.deepEqual(ALWAYS_ENV_PRESETS, ['base', 'caches']);
});

test('toolchain preset values match spec 4.1', async () => {
  const {TOOL_ENV_PRESETS, TOOL_ENV_PRESET_NETWORK} = await toolAccess();
  const expected = {
    gradle: {GRADLE_USER_HOME: '<S>/cache/gradle', GRADLE_RO_DEP_CACHE: '<H:gradle>/caches'},
    maven: {
      MAVEN_OPTS: '-Dmaven.repo.local=<S>/cache/m2 -Dmaven.repo.local.tail=<H:m2>/repository',
      MAVEN_USER_HOME: '<S>/cache/maven',
    },
    go: {GOFLAGS: '-mod=readonly', GOPROXY: 'off', GOTOOLCHAIN: 'local'},
    cargo: {CARGO_HOME: '<S>/cache/cargo', CARGO_NET_OFFLINE: 'true'},
    dotnet: {
      DOTNET_CLI_HOME: '<S>/cache/dotnet', NUGET_PACKAGES: '<H:nuget>', NUGET_HTTP_CACHE_PATH: '<S>/cache/nuget-http',
      DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1', MSBUILDDISABLENODEREUSE: '1',
    },
    bundler: {BUNDLE_USER_CACHE: '<S>/cache/bundle', BUNDLE_USER_PLUGIN: '<S>/cache/bundle-plugin', GEM_SPEC_CACHE: '<S>/cache/gem-spec'},
    deno: {DENO_DIR: '<S>/cache/deno', DENO_NO_UPDATE_CHECK: '1', DENO_NO_PROMPT: '1'},
    pnpm: {
      COREPACK_HOME: '<S>/cache/corepack', COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0', XDG_STATE_HOME: '<S>/state',
    },
    poetry: {POETRY_NO_INTERACTION: '1', PYTHON_KEYRING_BACKEND: 'keyring.backends.null.Keyring'},
    uv: {UV_OFFLINE: '1', UV_FROZEN: '1', UV_PYTHON_DOWNLOADS: 'never'},
  };
  for (const [id, values] of Object.entries(expected)) assert.deepEqual(TOOL_ENV_PRESETS[id], values, id);
  assert.equal(TOOL_ENV_PRESETS.caches.POETRY_CACHE_DIR, '<S>/cache/poetry');
  assert.equal(TOOL_ENV_PRESETS.caches.UV_CACHE_DIR, '<S>/cache/uv');
  assert.deepEqual(TOOL_ENV_PRESET_NETWORK, {gradle: 'loopback', dotnet: 'loopback'});
  assert.ok(Object.isFrozen(TOOL_ENV_PRESET_NETWORK));
});

test('every host path token is registered', async () => {
  const {hostPathTokens, TOOL_ENV_PRESETS, TOOL_HOST_PATHS} = await toolAccess();
  assert.deepEqual(TOOL_HOST_PATHS, {
    gradle: {env: 'GRADLE_USER_HOME', default: '~/.gradle'}, m2: {env: null, default: '~/.m2'},
    cargo: {env: 'CARGO_HOME', default: '~/.cargo'}, nuget: {env: 'NUGET_PACKAGES', default: '~/.nuget/packages'},
    corepack: {env: 'COREPACK_HOME', default: '~/.cache/node/corepack'},
    'poetry-venvs': {env: 'POETRY_VIRTUALENVS_PATH', default: {darwin: '~/Library/Caches/pypoetry/virtualenvs', linux: '~/.cache/pypoetry/virtualenvs'}},
    deno: {env: 'DENO_DIR', default: {darwin: '~/Library/Caches/deno', linux: '~/.cache/deno'}},
  });
  const presetIds = Object.keys(TOOL_ENV_PRESETS);
  for (const preset of Object.values(TOOL_ENV_PRESETS)) {
    for (const value of Object.values(preset)) {
      for (const [, id] of value.matchAll(/<H:([a-z][a-z0-9-]*)>/g)) assert.ok(Object.hasOwn(TOOL_HOST_PATHS, id));
      assert.doesNotMatch(value.replace(/<S>|<H:[a-z][a-z0-9-]*>/g, ''), /[<>]/);
    }
  }
  assert.deepEqual(hostPathTokens([...presetIds, 'gradle']), ['gradle', 'm2', 'nuget']);
});

test('hostPathTokens rejects unknown token in injected table', async () => {
  const {hostPathTokens} = await toolAccess();
  for (const value of ['<H:nope>', '<X>']) {
    assert.throws(() => hostPathTokens(['injected'], {injected: {TEST_PATH: value}}), /Invalid tool environment token/);
  }
});

test('resolveHostPaths prefers env then platform default', async () => {
  const {resolveHostPaths} = await toolAccess();
  const required = {gradle: '/u/.gradle', m2: '/u/.m2', cargo: '/u/.cargo', nuget: '/u/.nuget/packages'};
  for (const [platform, venvs, deno] of [
    ['darwin', '/u/Library/Caches/pypoetry/virtualenvs', '/u/Library/Caches/deno'],
    ['linux', '/u/.cache/pypoetry/virtualenvs', '/u/.cache/deno'],
    ['win32', undefined, undefined],
  ]) {
    assert.deepEqual(resolveHostPaths({env: {}, userHome: '/u', platform}),
      {...required, corepack: '/u/.cache/node/corepack', 'poetry-venvs': venvs, deno});
  }
  const env = {COREPACK_HOME: '/c', POETRY_VIRTUALENVS_PATH: '/p', DENO_DIR: '/d'};
  assert.deepEqual(resolveHostPaths({env, userHome: '/u', platform: 'win32'}),
    {...required, corepack: '/c', 'poetry-venvs': '/p', deno: '/d'});
  const {gradle, m2, cargo, nuget} = resolveHostPaths({env: {GRADLE_USER_HOME: '/g', CARGO_HOME: '/c', NUGET_PACKAGES: '/n'}, userHome: '/u'});
  assert.deepEqual({gradle, m2, cargo, nuget}, {...required, gradle: '/g', cargo: '/c', nuget: '/n'});
});

test('all requestable presets render together without key conflict', async () => {
  const {ALWAYS_ENV_PRESETS, REQUESTABLE_ENV_PRESETS, renderEnv, resolveHostPaths} = await toolAccess();
  const hostPaths = resolveHostPaths({env: {}, userHome: '/u', platform: 'darwin'});
  assert.doesNotThrow(() => renderEnv([...ALWAYS_ENV_PRESETS, ...REQUESTABLE_ENV_PRESETS], '/s', hostPaths));
});

test('optional shim ids are exported and separate from required', async () => {
  const {OPTIONAL_SHIM_HOST_PATH_IDS} = await toolAccess();
  assert.deepEqual(OPTIONAL_SHIM_HOST_PATH_IDS, {pnpm: ['corepack'], poetry: ['poetry-venvs'], deno: ['deno']});
  assert.ok(Object.isFrozen(OPTIONAL_SHIM_HOST_PATH_IDS));
  for (const ids of Object.values(OPTIONAL_SHIM_HOST_PATH_IDS)) assert.ok(Object.isFrozen(ids));
});

test('hostPathPreflight skips absent optional host paths', {skip: process.platform === 'win32' && 'path notation: the host path rule accepts only POSIX path characters, so every Windows path (drive colon, backslash) is held; the presets that use it are unmeasured on win32'}, async t => {
  const {hostPathPreflight} = await toolAccess();
  const userHome = await realpath(await mkdtemp(path.join(tmpdir(), 'arc-optional-host-')));
  t.after(() => removeTree(userHome));
  assert.equal(await hostPathPreflight({grants: {envPresets: ['pnpm', 'poetry', 'deno']}, userHome,
    homes: {}, env: {}, worktree: '/repo', io: fs}), null);
});

test('hostPathPreflight applies rules to present optional host paths', {skip: process.platform === 'win32' && 'path notation: the host path rule accepts only POSIX path characters, so every Windows path (drive colon, backslash) is held; the presets that use it are unmeasured on win32'}, async t => {
  const {hostPathPreflight} = await toolAccess();
  const userHome = await realpath(await mkdtemp(path.join(tmpdir(), 'arc-optional-host-')));
  t.after(() => removeTree(userHome));
  const valid = path.join(userHome, 'valid'), space = path.join(userHome, 'has space');
  const link = path.join(userHome, 'link'), file = path.join(userHome, 'file');
  const protectedDir = path.join(userHome, '.ssh/corepack');
  for (const directory of [valid, space, protectedDir]) await mkdir(directory, {recursive: true});
  await symlink(valid, link);
  await writeFile(file, '');
  const check = (preset, key, value, io = fs) => hostPathPreflight({grants: {envPresets: [preset]},
    userHome, homes: {}, env: {[key]: value}, worktree: '/repo', io});
  for (const value of ['rel/corepack', `${valid}/../valid`, space, link, file, userHome, protectedDir, 1]) {
    assert.equal(await check('pnpm', 'COREPACK_HOME', value), 'permission_scope_unverified', String(value));
  }
  assert.equal(await check('pnpm', 'COREPACK_HOME', valid), null);
  assert.equal(await check('pnpm', 'COREPACK_HOME', valid, {...fs, lstat: async () => {
    throw Object.assign(Error('fixture lstat denied'), {code: 'EACCES'});
  }}), 'permission_scope_unverified');
  assert.equal(await check('deno', 'DENO_DIR', link), 'permission_scope_unverified');
  assert.equal(await check('poetry', 'POETRY_VIRTUALENVS_PATH', link), 'permission_scope_unverified');
});

test('renderEnv substitutes scratch and host tokens', async () => {
  const {renderEnv} = await toolAccess();
  assert.deepEqual(renderEnv(['gradle'], '/s', {gradle: '/h'}),
    [['GRADLE_RO_DEP_CACHE', '/h/caches'], ['GRADLE_USER_HOME', '/s/cache/gradle']]);
  assert.deepEqual(renderEnv(['maven'], '/s', {m2: '/h2'}), [
    ['MAVEN_OPTS', '-Dmaven.repo.local=/s/cache/m2 -Dmaven.repo.local.tail=/h2/repository'],
    ['MAVEN_USER_HOME', '/s/cache/maven'],
  ]);
});

test('renderEnv throws when host path missing', async () => {
  const {renderEnv} = await toolAccess();
  assert.throws(() => renderEnv(['gradle'], '/s', {}), /missing host path.*gradle/i);
});

test('daemon-off and gradle render without key conflict', async () => {
  const {renderEnv} = await toolAccess();
  assert.deepEqual(renderEnv(['daemon-off', 'gradle'], '/s', {gradle: '/h'}), [
    ['GRADLE_OPTS', '-Dorg.gradle.daemon=false'],
    ['GRADLE_RO_DEP_CACHE', '/h/caches'],
    ['GRADLE_USER_HOME', '/s/cache/gradle'],
    ['NX_DAEMON', 'false'],
  ]);
});

test('renderEnv throws on duplicate keys from a repeated toolchain preset', async () => {
  const {renderEnv} = await toolAccess();
  assert.throws(() => renderEnv(['gradle', 'gradle'], '/s', {gradle: '/h'}), /Duplicate tool environment key/);
});

test('unknown preset is invalid_request', async () => {
  const {toolAccessReasons} = await toolAccess();
  assert.deepEqual(toolAccessReasons({platform: 'codex', role: tester, route: 'bridge',
    toolAccess: request({envPresets: ['sbt']})}).reasons, ['invalid_request']);
});

test('held preset gate is permission_scope_unverified', async () => {
  const {TOOL_ACCESS_GATES, toolAccessReasons} = await toolAccess();
  for (const [platform, id] of [['codex', 'maven'], ['claude', 'go']]) {
    const toolAccessGates = {...TOOL_ACCESS_GATES, [`env.${id}`]: {[platform]: 'held'}};
    assert.deepEqual(toolAccessReasons({platform, role: tester, route: 'bridge',
      toolAccess: request({envPresets: [id]}), policy: {toolAccessGates}, hostOs: 'darwin'}).reasons, ['permission_scope_unverified']);
  }
});

test('codex gradle preset is conditional with spec condition', async () => {
  const {effectiveGrants, toolAccessReasons} = await toolAccess();
  const result = toolAccessReasons({platform: 'codex', role: tester, route: 'bridge',
    toolAccess: request({network: 'loopback', envPresets: ['gradle']}), hostOs: 'darwin'});
  assert.deepEqual(result.reasons, []);
  assert.deepEqual(result.conditions.find(({mechanism}) => mechanism === 'env.gradle'), {
    mechanism: 'env.gradle',
    condition: 'host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon (G1c); scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured, G1b-K)',
  });
  const access = request({envPresets: ['gradle']});
  assert.deepEqual(toolAccessReasons({platform: 'codex', role: impl, route: 'bridge', toolAccess: access, hostOs: 'darwin'}).reasons, []);
  assert.equal(effectiveGrants('codex', impl, access).network, null);
});

const measuredToolchains = [
  {id: 'gradle', codex: 'G1c', claude: 'G1', condition: 'host caches must be pre-warmed (extracted wrapper distribution with its .ok marker, dependencies in the host Gradle caches); run with --offline; host gradle.properties, init.d and init scripts are not applied; Gradle needs network loopback, also with --no-daemon (G1c); scratch gradle.properties sets org.gradle.vfs.watch=false and kotlin.compiler.execution.strategy=in-process (vfs.watch=false suppresses the FSEvents watcher warning; Kotlin JVM plugin builds measured, G1b-K)'},
  {id: 'maven', codex: 'G2r', claude: 'G2r', condition: 'host caches must be pre-warmed (dependencies and plugins in the host ~/.m2/repository; wrapper distributions extracted under ~/.m2/wrapper/dists in bin or only-script layout); Maven 3.9+ (maven.repo.local.tail); run with -o; host settings.xml, settings-security.xml and .mavenrc are not applied'},
  {id: 'go', codex: 'G3', claude: 'G3', condition: 'all modules must already be in the host module cache with a complete go.sum; GOPROXY=off, -mod=readonly and GOTOOLCHAIN=local are set'},
  {id: 'cargo', codex: 'G4', claude: 'G4', condition: 'crates must already be cached in the host registry; run with --offline; host Cargo config.toml and credentials are not applied'},
  {id: 'dotnet', codex: 'G5', claude: 'G5', condition: 'packages must already be restored on the host; run with --no-restore; host NuGet.Config is not applied; needs network loopback (the vstest runner talks to the test host over loopback)'},
  {id: 'bundler', codex: 'G6', claude: 'G6', condition: 'gems must already be installed on the host (bundle install is host-only)'},
  {id: 'deno', codex: 'G7a', claude: 'G7a', condition: 'dependencies must already be cached in the host DENO_DIR or vendored; run with --cached-only; measured on macOS only'},
  {id: 'pnpm', codex: 'G9', claude: 'G9', condition: 'node_modules must already be installed on the host (pnpm install is host-only); corepack runs offline from the host corepack cache; host pnpm rc is not applied'},
  {id: 'poetry', codex: 'G10', claude: 'G10', condition: 'the project virtualenv must already exist on the host (poetry install is host-only), as in-project .venv or in the default host virtualenvs directory created from the same project path; host poetry config is not read; keyring is disabled; measured on macOS only'},
  {id: 'uv', codex: 'G11', claude: 'G11', condition: 'the project environment must already be synced on the host (uv sync is host-only); offline and frozen'},
].map(({id, codex, claude, condition}) => ({
  id,
  codex: {gate: 'conditional', cli: 'Codex 0.174.0', date: '2026-12-08', measurement: codex, condition},
  claude: {gate: 'conditional', cli: 'Claude 2.1.337', date: '2026-12-08', measurement: claude, condition},
}));

test('measured toolchain gates have no unmeasured for codex and claude', async () => {
  const {TOOL_ACCESS_GATES} = await toolAccess();
  for (const {id} of measuredToolchains) {
    const gates = TOOL_ACCESS_GATES[`env.${id}`];
    for (const platform of ['codex', 'claude']) {
      assert.ok(['pass', 'conditional', 'held'].includes(gates[platform]), `${platform} env.${id}: ${gates[platform]}`);
    }
    assert.equal(gates.grok, 'unmeasured');
    assert.equal(gates.gemini, 'held');
  }
});

test('measured toolchain gates match measurement record', async () => {
  const {TOOL_ACCESS_GATES, TOOL_ACCESS_CONDITIONS} = await toolAccess();
  for (const {id, ...records} of measuredToolchains) {
    const mechanism = `env.${id}`;
    for (const [platform, {gate, condition}] of Object.entries(records)) {
      assert.equal(TOOL_ACCESS_GATES[mechanism][platform], gate, `${platform} ${mechanism}`);
      assert.equal(TOOL_ACCESS_CONDITIONS[mechanism][platform], condition, `${platform} ${mechanism}`);
    }
  }
});

test('toolchain gate comments cite version date and measurement', async () => {
  const lines = (await readFile(moduleUrl, 'utf8')).split('\n');
  for (const {id, ...records} of measuredToolchains) {
    for (const {gate, cli, date, measurement, condition} of Object.values(records)) {
      const key = `'env.${id}': '${gate}',`;
      const comment = `// ${cli}, ${date}, ${measurement}`;
      const index = lines.findIndex((line, i) => line.trim() === comment && lines[i + 1]?.trim() === key);
      assert.ok(index >= 0, `${comment} above ${key}`);
      if (condition === 'toolchain not installed') assert.equal(lines[index - 1]?.trim(), '// toolchain not installed');
    }
  }
});

test('gradle condition reflects G1b-K', async () => {
  const {TOOL_ACCESS_GATES, TOOL_ACCESS_CONDITIONS} = await toolAccess();
  for (const platform of ['codex', 'claude']) {
    const condition = TOOL_ACCESS_CONDITIONS['env.gradle'][platform];
    assert.equal(TOOL_ACCESS_GATES['env.gradle'][platform], 'conditional');
    assert.match(condition, /Kotlin JVM plugin builds measured, G1b-K/);
    assert.doesNotMatch(condition, /Kotlin builds unmeasured/);
  }
});

test('hostPathPreflight rejects each rule violation', {skip: process.platform === 'win32' && 'path notation: the host path rule accepts only POSIX path characters, so every Windows path (drive colon, backslash) is held; the presets that use it are unmeasured on win32'}, async t => {
  const {hostPathPreflight} = await toolAccess();
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'arc-toolchain-')));
  t.after(() => removeTree(root));
  const userHome = path.join(root, 'home');
  const gradle = path.join(userHome, '.gradle');
  const codex = path.join(root, 'cli', 'codex');
  const worktree = path.join(gradle, 'worktree');
  const space = path.join(root, 'My Gradle');
  const protectedPath = path.join(userHome, '.ssh', 'gradle');
  const link = path.join(userHome, 'linked-gradle');
  const regularFile = path.join(root, 'regular-file');
  for (const dir of [path.join(worktree, '.git'), path.join(codex, 'cache'), space, protectedPath]) {
    await mkdir(dir, {recursive: true});
  }
  await symlink(gradle, link, 'dir');
  await writeFile(regularFile, 'fixture');
  const context = {
    grants: request({envPresets: ['gradle']}), userHome, homes: {codex}, worktree, io: {realpath, stat},
  };
  for (const [name, value] of [
    ['relative', 'rel/g'],
    ['non-normalized', `${gradle}/../.gradle`],
    ['contains space', space],
    ['symlink component', path.join(link, 'worktree')],
    ['missing', path.join(root, 'missing')],
    ['regular file', regularFile],
    ['user home', userHome],
    ['CLI home', codex],
    ['CLI home ancestor', path.dirname(codex)],
    ['CLI home descendant', path.join(codex, 'cache')],
    ['protected directory', protectedPath],
  ]) {
    await t.test(name, async () => {
      assert.equal(await hostPathPreflight({...context, env: {GRADLE_USER_HOME: value}}), 'permission_scope_unverified');
    });
  }
  await t.test('valid host path can contain a protected entry', async () => {
    assert.equal(await hostPathPreflight({...context, env: {GRADLE_USER_HOME: gradle}}), null);
  });
  await t.test('preset without host tokens skips validation', async () => {
    assert.equal(await hostPathPreflight({...context, grants: request({envPresets: ['go']}), env: {GRADLE_USER_HOME: 'rel/g'}}), null);
  });
});

test('hostPathPreflight validates both shim and environment host paths', {skip: process.platform === 'win32' && 'path notation: the host path rule accepts only POSIX path characters, so every Windows path (drive colon, backslash) is held; the presets that use it are unmeasured on win32'}, async t => {
  const {hostPathPreflight} = await toolAccess();
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'arc-cargo-preflight-')));
  t.after(() => removeTree(root));
  const userHome = path.join(root, 'home');
  const codex = path.join(root, 'cli');
  const valid = path.join(userHome, '.cargo');
  const cliChild = path.join(codex, 'cache');
  const forbiddenChar = path.join(root, 'Cargo Cache');
  const link = path.join(root, 'cargo-link');
  for (const dir of [valid, cliChild, forbiddenChar]) await mkdir(dir, {recursive: true});
  await symlink(valid, link, 'dir');
  const context = {
    grants: request({envPresets: ['cargo', 'gradle']}), userHome, homes: {codex}, worktree: root, io: {realpath, stat},
  };
  for (const [name, value] of [
    ['user home', userHome],
    ['CLI home descendant', cliChild],
    ['forbidden character', forbiddenChar],
    ['symlink', link],
  ]) {
    await t.test(name, async () => {
      const env = {CARGO_HOME: value, GRADLE_USER_HOME: valid};
      assert.equal(await hostPathPreflight({...context, env}), 'permission_scope_unverified');
    });
  }
  assert.equal(await hostPathPreflight({...context, env: {GRADLE_USER_HOME: valid}}), null);
  assert.equal(await hostPathPreflight({...context, env: {GRADLE_USER_HOME: cliChild}}), 'permission_scope_unverified');
});

test('buildToolContext exposes hostPaths and renders host tokens', async t => {
  const {buildToolContext} = await toolAccess();
  const result = buildToolContext({
    platform: 'codex', role: tester, dispatchId: '12345678-abcd-1234-abcd-123456789abc',
    toolAccess: request({envPresets: ['gradle']}), env: {GRADLE_USER_HOME: '/fixture/host-gradle'},
    userHome: '/fixture/user-home', homes: {codex: '/fixture/codex'}, worktree: '/fixture/worktree',
  });
  assert.equal(result.hostPaths.gradle, '/fixture/host-gradle');
  assert.equal(Object.fromEntries(result.env).GRADLE_RO_DEP_CACHE, '/fixture/host-gradle/caches');
});

test('FORBIDDEN is the single source', async () => {
  const {FORBIDDEN, resolveForbidden, TOOL_PATHS, TOOL_UNIX_SOCKETS} = await toolAccess();
  const homes = {codex: hostPath('/cli/codex'), claude: hostPath('/cli/claude'), grok: hostPath('/cli/grok'), gemini: hostPath('/cli/gemini')};
  const args = {worktree: hostPath('/w'), userHome: hostPath('/u'), homes, env: {SSH_AUTH_SOCK: hostPath('/tmp/ssh.sock')}};
  const resolved = resolveForbidden(args);
  for (const expected of [path.join(hostPath('/w'), '.git'), path.join(hostPath('/w'), '.codex'), ...Object.values(homes)]) {
    assert.ok(resolved.write.some(entry => entry.path === expected && entry.kind === 'dir'), expected);
  }
  for (const path of Object.values(homes)) assert.ok(resolved.readWhenExternal.some(entry => entry.path === path));
  if (process.platform !== 'win32') assert.ok(resolved.sockets.includes('/var/run/docker.sock'));
  assert.ok(resolved.sockets.includes(hostPath('/tmp/ssh.sock')));
  assert.ok(!resolveForbidden({...args, env: {}}).sockets.includes('$SSH_AUTH_SOCK'));
  assert.deepEqual(resolved.envWhenExternal, FORBIDDEN.envWhenExternal);
  const forbidden = new Set([...resolved.write.map(entry => entry.path), ...resolved.sockets]);
  for (const path of [...Object.values(TOOL_PATHS), ...Object.values(TOOL_UNIX_SOCKETS)]) assert.ok(!forbidden.has(path));
});

test('new modules contain no platform name branches', async () => {
  await toolAccess();
  for (const url of [moduleUrl, new URL('host-service.mjs', moduleUrl)]) {
    const source = await readFile(url, 'utf8');
    assert.doesNotMatch(source, /(===|!==)\s*['"](codex|claude|grok|gemini)['"]/);
    assert.doesNotMatch(source, /case ['"](codex|claude|grok|gemini)['"]/);
  }
});

test('measured host service gates expose the MI-A and MI-B conditions', async () => {
  const {TOOL_ACCESS_GATES, TOOL_ACCESS_CONDITIONS} = await toolAccess();
  assert.deepEqual(TOOL_ACCESS_GATES['network.full'], {
    codex: 'held', claude: 'held', gemini: 'held', grok: 'unmeasured',
  });
  assert.deepEqual(TOOL_ACCESS_GATES['service.browser-playwright-chromium'], {
    codex: 'conditional', claude: 'conditional', gemini: 'held', grok: 'unmeasured',
  });
  for (const platform of ['codex', 'claude']) {
    assert.equal(TOOL_ACCESS_GATES['service.browser-cdp'][platform], 'conditional');
    assert.equal(TOOL_ACCESS_CONDITIONS['service.browser-cdp'][platform],
      'home and ~/Library reads denied (MI-A); files outside home such as /etc remain readable through file://; concurrent loopback dispatches can connect to the unauthenticated CDP port (R-1)' +
      '; ' + 'Linux: Landlock allowlist denies home and other unlisted paths; seccomp denies all sockets except NETLINK_ROUTE, AF_UNIX stream/seqpacket creation and socketpair, and denies every connect() inside the browser; the host relay exposes an unauthenticated loopback CDP port that rejects requests with an Origin header or a foreign Host (R-1). Windows: held (isolation_unavailable).');
    assert.equal(TOOL_ACCESS_CONDITIONS['service.browser-playwright-chromium'][platform],
      'home and ~/Library reads denied except the Chromium bundle and global Playwright package directories and the Node executable file (MI-B); additional reads allowed: metadata-only reads of home ancestor directories of allowed paths (D-f); files outside home such as /etc remain readable through file://; the browser can reach every host loopback port; the wsEndpoint has a GUID path but no authentication; the server Playwright version must match the measured major.minor (mismatch holds at preflight) and the client must use the same major.minor (a client mismatch fails at connect)');
    for (const engine of ['firefox', 'webkit']) {
      const mechanism = `service.browser-playwright-${engine}`;
      assert.equal(TOOL_ACCESS_GATES[mechanism][platform], 'held');
      assert.equal(TOOL_ACCESS_CONDITIONS[mechanism][platform], 'not measured (chromium only scope)');
    }
  }
});

test('host directory rejects protected paths in both containment directions', async t => {
  const {buildToolContext} = await toolAccess();
  // buildToolContext derives the host directory from the running OS; linux uses the verified temp root and uid.
  const linuxRoot = process.platform === 'linux' ? await realpath(tmpdir()) : null;
  const hostDir = linuxRoot ? `${linuxRoot}/arc-host-${process.geteuid()}-01234567` : '/private/tmp/arc-host-01234567';
  const build = protectedHome => buildToolContext({
    platform: 'codex', role: tester, dispatchId: '01234567-1111-4111-8111-111111111111',
    toolAccess: request({services: ['browser-cdp']}), uid: 501, userHome: '/users/test',
    homes: {codex: protectedHome}, worktree: '/worktree',
  });
  for (const [name, home] of [
    ['protected path contains host directory', linuxRoot ?? '/private/tmp'],
    ['host directory contains protected path', hostDir + '/codex'],
  ]) {
    await t.test(name, () => {
      assert.throws(() => build(home), {reasonCode: 'permission_scope_unverified'});
    });
  }
  assert.equal(build(hostDir + '-sibling').hostDir, hostDir);
});

const toolchainCredentials = [
  '~/.gradle/gradle.properties', '~/.m2/settings.xml', '~/.m2/settings-security.xml',
  '~/.cargo/credentials.toml', '~/.cargo/credentials', '~/.nuget/NuGet/NuGet.Config',
  '~/.gem/credentials', '~/.bundle/config',
];

test('forbidden includes toolchain credential reads', async () => {
  const {FORBIDDEN} = await toolAccess();
  for (const filename of toolchainCredentials) {
    for (const entries of [FORBIDDEN.readWhenExternal, FORBIDDEN.write]) {
      assert.deepEqual(entries.find(entry => entry.path === filename), {path: filename, kind: 'file'});
    }
  }
});

test('forbidden write includes toolchain config and exec points', async () => {
  const {FORBIDDEN} = await toolAccess();
  for (const [kind, names] of [
    ['dir', ['~/.gradle/init.d', '~/.cargo/bin', '~/.rustup', '~/.sbt', '~/.nuget/NuGet']],
    ['file', ['~/.gradle/init.gradle', '~/.gradle/init.gradle.kts', '~/.mavenrc', '~/.cargo/config.toml', '~/.gemrc']],
  ]) {
    for (const filename of names) {
      assert.deepEqual(FORBIDDEN.write.find(entry => entry.path === filename), {path: filename, kind});
      assert.ok(!FORBIDDEN.readWhenExternal.some(entry => entry.path === filename), filename);
    }
  }
});

async function registrationsFixture(t) {
  const {resolveHostPaths} = await toolAccess();
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'arc-tool-paths-')));
  t.after(() => removeTree(root));
  const userHome = path.join(root, 'home');
  const gradle = path.join(root, 'gradle');
  const cliHome = path.join(gradle, 'cli');
  const protectedDir = path.join(gradle, 'protected', 'init.d');
  const cache = path.join(gradle, 'caches', 'modules-2');
  const names = ['init.d', 'bin', 'wrapper', 'x.properties', 'config.toml', 'settings.xml', 'credentials'];
  for (const directory of [userHome, cache, path.join(cliHome, 'child'), path.join(protectedDir, 'child'),
    ...names.map(name => path.join(gradle, name))]) {
    await mkdir(directory, {recursive: true});
  }
  const linked = path.join(gradle, 'linked');
  await symlink(cache, linked, 'dir');
  const options = {
    hostPaths: resolveHostPaths({env: {GRADLE_USER_HOME: gradle}, userHome}),
    userHome, homes: {codex: cliHome}, forbidden: {write: [{path: protectedDir, kind: 'dir'}], readWhenExternal: []},
  };
  return {options, root, gradle, cliHome, protectedDir, cache, linked, names};
}

test('validateToolPaths rejects each rule', async t => {
  const {validateToolPaths} = await toolAccess();
  assert.equal(typeof validateToolPaths, 'function');
  const {options, root, gradle, cliHome, protectedDir, linked, names} = await registrationsFixture(t);
  for (const [value, rule] of [
    [gradle, 1], [path.join(root, 'outside'), 1],
    [path.dirname(protectedDir), 2], [path.join(protectedDir, 'child'), 2],
    ...names.map(name => [path.join(gradle, name), 3]),
    ['relative/cache', 4], [linked, 4], [options.userHome, 4], [path.join(cliHome, 'child'), 4],
  ]) {
    assert.deepEqual(await validateToolPaths({fixture: value}, options), [{id: 'fixture', rule}], value);
  }
});

test('validateToolPaths ignores host paths that have no default on this platform', async t => {
  const {validateToolPaths} = await toolAccess();
  const {options, gradle, cache} = await registrationsFixture(t);
  const hostPaths = {gradle, m2: undefined, cargo: undefined};
  assert.deepEqual(await validateToolPaths({fixture: cache}, {...options, hostPaths}), []);
  assert.deepEqual(await validateToolPaths({fixture: gradle}, {...options, hostPaths}), [{id: 'fixture', rule: 1}]);
});

test('validateToolPaths allows cache subdirectory', async t => {
  const {validateToolPaths} = await toolAccess();
  const {options, cache} = await registrationsFixture(t);
  assert.deepEqual(await validateToolPaths({fixture: cache}, options), []);
});

test('TOOL_PATHS stays empty and valid', async t => {
  const {TOOL_PATHS, validateToolPaths} = await toolAccess();
  const {options} = await registrationsFixture(t);
  assert.deepEqual(TOOL_PATHS, {});
  assert.deepEqual(await validateToolPaths(TOOL_PATHS, options), []);
});

test('resolveForbidden adds moved gradle and cargo protections', async () => {
  const {resolveForbidden} = await toolAccess();
  const {write, readWhenExternal} = resolveForbidden({worktree: hostPath('/repo'), userHome: hostPath('/u'), homes: {},
    env: {GRADLE_USER_HOME: hostPath('/g'), CARGO_HOME: hostPath('/c')}});
  for (const filename of [[hostPath('/g'), 'gradle.properties'], [hostPath('/c'), 'credentials.toml'], [hostPath('/c'), 'credentials'], [hostPath('/u'), '.gradle', 'gradle.properties']].map(parts => path.join(...parts))) {
    for (const entries of [write, readWhenExternal]) assert.deepEqual(entries.find(entry => entry.path === filename), {path: filename, kind: 'file'});
  }
  for (const [parts, kind] of [[[hostPath('/g'), 'init.d'], 'dir'], [[hostPath('/g'), 'init.gradle'], 'file'], [[hostPath('/g'), 'init.gradle.kts'], 'file'],
    [[hostPath('/c'), 'config.toml'], 'file'], [[hostPath('/c'), 'bin'], 'dir']]) {
    const filename = path.join(...parts);
    assert.deepEqual(write.find(entry => entry.path === filename), {path: filename, kind});
    assert.ok(!readWhenExternal.some(entry => entry.path === filename), filename);
  }
});

test('resolveForbidden output unchanged for default host paths', async () => {
  const {resolveForbidden, FORBIDDEN} = await toolAccess();
  const input = {worktree: '/repo', userHome: '/u', homes: {codex: '/codex', claude: '/claude'}};
  const defaults = resolveForbidden({...input, env: {}});
  assert.deepEqual(resolveForbidden({...input, env: {GRADLE_USER_HOME: '/u/.gradle', CARGO_HOME: '/u/.cargo'}}), defaults);
  assert.deepEqual(resolveForbidden({...input, env: {GRADLE_USER_HOME: '/u/.gradle/', CARGO_HOME: '/u/.cargo/'}}), defaults);
  for (const key of ['write', 'readWhenExternal']) {
    const entries = defaults[key];
    assert.equal(new Set(entries.map(({path, kind}) => JSON.stringify([path, kind]))).size, entries.length);
    assert.equal(entries.length, FORBIDDEN[key].length + 1); // One CLI token expands to two homes.
  }
});

test('resolveForbidden normalizes absolute moved host paths', async () => {
  const {resolveForbidden} = await toolAccess();
  const input = {worktree: '/repo', userHome: '/u', homes: {}};
  for (const [gradle, cargo, normalizedGradle] of [
    ['/opt/gradle/', '/opt/cargo/', '/opt/gradle'],
    ['/g/../c', '/opt/cargo/', '/c'],
  ]) {
    assert.deepEqual(
      resolveForbidden({...input, env: {GRADLE_USER_HOME: gradle, CARGO_HOME: cargo}}),
      resolveForbidden({...input, env: {GRADLE_USER_HOME: normalizedGradle, CARGO_HOME: '/opt/cargo'}}),
    );
  }
});

test('resolveForbidden ignores relative moved host paths', async () => {
  const {resolveForbidden} = await toolAccess();
  const input = {worktree: '/repo', userHome: '/u', homes: {}};
  const defaults = resolveForbidden({...input, env: {}});
  assert.deepEqual(resolveForbidden({...input, env: {GRADLE_USER_HOME: 'rel/g', CARGO_HOME: 'rel/c'}}), defaults);
});

test('forbidden includes new stack credentials', async () => {
  const {FORBIDDEN} = await toolAccess();
  for (const [path, kind] of [
    ['~/Library/Application Support/pypoetry/auth.toml', 'file'], ['~/.config/pypoetry/auth.toml', 'file'],
    ['~/Library/Preferences/pnpm/rc', 'file'], ['~/.config/pnpm/rc', 'file'], ['~/.local/share/uv/credentials', 'dir'],
  ]) {
    for (const entries of [FORBIDDEN.write, FORBIDDEN.readWhenExternal]) {
      assert.deepEqual(entries.find(entry => entry.path === path), {path, kind});
    }
  }
  for (const path of ['~/Library/Application Support/pypoetry', '~/.config/pypoetry', '~/.config/uv',
    '~/Library/Preferences/pnpm', '~/.config/pnpm']) {
    assert.deepEqual(FORBIDDEN.write.find(entry => entry.path === path), {path, kind: 'dir'});
    assert.ok(!FORBIDDEN.readWhenExternal.some(entry => entry.path === path), path);
  }
});

test('markerPreset maps spec markers', async () => {
  const {markerPreset} = await toolAccess();
  assert.equal(typeof markerPreset, 'function');
  for (const [preset, names] of [
    ['gradle', ['gradlew', 'build.gradle', 'build.gradle.kts', 'settings.gradle', 'settings.gradle.kts']],
    ['maven', ['pom.xml', 'mvnw']], ['go', ['go.mod']], ['cargo', ['Cargo.toml']],
    ['dotnet', ['App.csproj', 'App.fsproj', 'App.sln']], ['bundler', ['Gemfile']], ['deno', ['deno.json', 'deno.jsonc']],
    ['pnpm', ['pnpm-lock.yaml', 'pnpm-workspace.yaml']], ['poetry', ['poetry.lock']], ['uv', ['uv.lock']],
    [null, ['README.md', 'pom.xml.bak', 'cargo.toml', 'pyproject.toml']],
  ]) {
    for (const name of names) assert.equal(markerPreset(name), preset, name);
  }
});

test('suggestToolAccess maps new markers with injected gates', async () => {
  const {markerPreset, suggestToolAccess} = await toolAccess();
  const markers = ['pnpm-lock.yaml', 'poetry.lock', 'uv.lock'].map(path => ({path, envPreset: markerPreset(path)}));
  const policy = {toolAccessGates: {'env.pnpm': {codex: 'conditional'}, 'env.poetry': {codex: 'conditional'}, 'env.uv': {codex: 'conditional'}}};
  const suggestion = suggestToolAccess({platform: 'codex', markers, policy, hostOs: 'darwin'});
  assert.deepEqual(suggestion?.missingEnvPresets, ['pnpm', 'poetry', 'uv']);
  assert.equal(suggestion.toolAccess.network, null);
});

const gradleMarker = {path: 'gradlew', envPreset: 'gradle'};
const mavenMarker = {path: 'mvnw', envPreset: 'maven'};

test('suggestToolAccess from empty base raises network for gradle', async () => {
  const {suggestToolAccess} = await toolAccess();
  assert.equal(typeof suggestToolAccess, 'function');
  assert.deepEqual(suggestToolAccess({platform: 'codex', markers: [gradleMarker], hostOs: 'darwin'}), {
    markers: [gradleMarker], missingEnvPresets: ['gradle'],
    toolAccess: request({network: 'loopback', envPresets: ['gradle']}), unavailable: [],
  });
});

test('suggestToolAccess sorts marker paths in code-unit order', async () => {
  const {suggestToolAccess} = await toolAccess();
  const markers = [{path: 'build.gradle', envPreset: 'gradle'}, {path: 'Cargo.toml', envPreset: 'cargo'}];
  const suggestion = suggestToolAccess({platform: 'codex', markers, hostOs: 'darwin'});
  assert.deepEqual(suggestion.markers.map(({path}) => path), ['Cargo.toml', 'build.gradle']);
});

test('suggestToolAccess filters gated presets into unavailable', async () => {
  const {suggestToolAccess} = await toolAccess();
  const markers = [gradleMarker, mavenMarker];
  const heldMaven = {toolAccessGates: {'env.gradle': {codex: 'conditional'}, 'env.maven': {codex: 'held'}}};
  const suggestion = suggestToolAccess({platform: 'codex', markers, policy: heldMaven, hostOs: 'darwin'});
  assert.deepEqual(suggestion.markers, [gradleMarker, mavenMarker]);
  assert.deepEqual(suggestion.missingEnvPresets, ['gradle']);
  assert.deepEqual(suggestion.unavailable, [{envPreset: 'maven', gate: 'held'}]);
  const policy = {toolAccessGates: {'env.gradle': {codex: 'held'}, 'env.maven': {codex: 'pass'}}};
  const overridden = suggestToolAccess({platform: 'codex', markers, policy, hostOs: 'darwin'});
  assert.deepEqual(overridden.missingEnvPresets, ['maven']);
  assert.deepEqual(overridden.unavailable, [{envPreset: 'gradle', gate: 'held'}]);
});

test('suggestToolAccess keeps explicit base and sorts presets', async () => {
  const {suggestToolAccess} = await toolAccess();
  const baseAccess = request({network: 'domains', domains: ['example.com'], envPresets: ['ci']});
  const suggestion = suggestToolAccess({platform: 'codex', baseAccess, markers: [gradleMarker], hostOs: 'darwin'});
  assert.deepEqual(suggestion.toolAccess, {...baseAccess, envPresets: ['ci', 'gradle']});
  assert.deepEqual(baseAccess.envPresets, ['ci']);
});

test('suggestToolAccess with DEFAULT_TOOL_ACCESS base', async () => {
  const {suggestToolAccess, DEFAULT_TOOL_ACCESS} = await toolAccess();
  assert.ok(DEFAULT_TOOL_ACCESS);
  const suggestion = suggestToolAccess({platform: 'codex', baseAccess: DEFAULT_TOOL_ACCESS, markers: [gradleMarker], hostOs: 'darwin'});
  assert.deepEqual(suggestion.toolAccess, request({network: 'loopback', envPresets: ['gradle']}));
});

test('suggestToolAccess returns null when nothing missing or unavailable', async () => {
  const {suggestToolAccess} = await toolAccess();
  const baseAccess = request({network: 'loopback', envPresets: ['gradle']});
  for (const markers of [[], [gradleMarker]]) {
    assert.equal(suggestToolAccess({platform: 'codex', baseAccess, markers, hostOs: 'darwin'}), null);
  }
});

test('suggestion toolAccess null when only unavailable', async () => {
  const {suggestToolAccess} = await toolAccess();
  const policy = {toolAccessGates: {'env.maven': {codex: 'held'}}};
  assert.deepEqual(suggestToolAccess({platform: 'codex', markers: [mavenMarker], policy, hostOs: 'darwin'}), {
    markers: [mavenMarker], missingEnvPresets: [], toolAccess: null, unavailable: [{envPreset: 'maven', gate: 'held'}],
  });
});

const winTemp = 'C:\\Users\\u\\AppData\\Local\\Temp';
const winInject = (overrides = {}) => ({tmpdir: () => winTemp, realpath: x => x, owned: () => true, ...overrides});

test('T6-win32-scratch-paths: native scratch and Codex scratchRoot sit under the verified Temp', async () => {
  const {buildToolContext, nativeScratchFor} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  assert.equal(nativeScratchFor(dispatchId, 'win32', winInject()), `${winTemp}\\arc-native-12345678`);
  const build = (extra = {}) => buildToolContext({
    platform: 'codex', role: tester, dispatchId, toolAccess: request(), uid: 'S-1-5-21-1',
    userHome: 'C:\\Users\\u', homes: {codex: 'C:\\Users\\u\\.codex'}, worktree: 'C:\\w', ...extra,
  });
  assert.equal(build({hostPlatform: 'win32', temp: winInject()}).scratch, `${winTemp}\\arc-bridge-12345678`);
  assert.equal(build({hostPlatform: 'darwin'}).scratch, '/private/tmp/arc-bridge-12345678');
  assert.throws(() => build({hostPlatform: 'win32', temp: winInject({owned: () => false})}), {reasonCode: 'scratch_unverified'});
  assert.throws(() => nativeScratchFor(dispatchId, 'win32', winInject({tmpdir: () => '\\\\srv\\share'})), {reasonCode: 'scratch_unverified'});
});

const windowsMechanisms = ['scratch', 'env.base', 'env.caches', 'env.ci', 'env.daemon-off', 'env.polling',
  'network.loopback', 'unixSockets.scratch', 'codexProfile'];
const unverified = {reasons: ['permission_scope_unverified'], conditions: []};

test('windows tool access keeps only the measured mechanisms', async t => {
  const {effectiveGrants, toolAccessReasons, TOOL_ACCESS_GATES, TOOL_PATHS, TOOL_UNIX_SOCKETS} = await toolAccess();
  const measured = request({network: 'loopback', envPresets: ['ci', 'daemon-off', 'polling']});
  assert.deepEqual(new Set(effectiveGrants('codex', tester, measured, 'win32').mechanisms), new Set(windowsMechanisms));
  // The path and socket registries are empty, so one fixture ID is accepted in each to reach their mechanisms.
  const hasOwn = Object.hasOwn;
  t.mock.method(Object, 'hasOwn', (object, key) =>
    ([TOOL_PATHS, TOOL_UNIX_SOCKETS].includes(object) && key === 'fixture') || hasOwn(object, key));
  const allPass = {toolAccessGates: Object.fromEntries(Object.keys(TOOL_ACCESS_GATES).map(id => [id, {codex: 'pass', claude: 'pass'}]))};
  for (const platform of ['codex', 'claude']) {
    const evaluate = (access, hostOs, policy) => toolAccessReasons({platform, role: tester, route: 'bridge', toolAccess: access, policy, hostOs});
    assert.deepEqual(evaluate(measured, 'win32').reasons, [], platform);
    assert.deepEqual(evaluate(measured, 'win32'), evaluate(measured, 'darwin'), platform);
    for (const access of [
      request({network: 'domains', domains: ['example.com']}), request({network: 'full'}),
      ...measuredToolchains.map(({id}) => request({envPresets: [id]})),
      request({paths: ['fixture']}), request({unixSockets: ['fixture']}),
    ]) {
      const label = `${platform} ${JSON.stringify(access)}`;
      assert.deepEqual(evaluate(access, 'win32'), unverified, label);
      assert.deepEqual(evaluate(access, 'darwin', allPass).reasons, [], label);
      assert.deepEqual(evaluate(access, 'win32', allPass), unverified, `${label} with injected gates`);
    }
  }
});

test('windows default presets exclude unmeasured toolchains', async () => {
  const {DEFAULT_TOOL_ACCESS, defaultEnvPresetCandidates, suggestToolAccess} = await toolAccess();
  const markers = [{path: 'go.mod', envPreset: 'go'}, {path: 'gradlew', envPreset: 'gradle'}];
  for (const platform of ['codex', 'claude']) {
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, hostOs: 'win32'}), [], platform);
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, hostOs: 'darwin'}), ['go', 'gradle'], platform);
    assert.deepEqual(suggestToolAccess({platform, baseAccess: DEFAULT_TOOL_ACCESS, markers, hostOs: 'win32'}), {
      markers, missingEnvPresets: [], toolAccess: null,
      unavailable: [{envPreset: 'go', gate: 'unmeasured'}, {envPreset: 'gradle', gate: 'unmeasured'}],
    }, platform);
  }
});

test('windows Codex writer always uses the profile mechanism', async () => {
  const {effectiveGrants} = await toolAccess();
  for (const role of [impl, tester]) {
    assert.ok(effectiveGrants('codex', role, null, 'win32').mechanisms.includes('codexProfile'), role);
    assert.ok(!effectiveGrants('codex', role, null, 'darwin').mechanisms.includes('codexProfile'), role);
    assert.ok(!effectiveGrants('claude', role, null, 'win32').mechanisms.includes('codexProfile'), role);
  }
});

test('windows tool context points TEMP and TMP at the scratch', async () => {
  const {buildToolContext} = await toolAccess();
  for (const platform of ['codex', 'claude']) {
    const build = extra => buildToolContext({
      platform, role: tester, dispatchId: '12345678-abcd-1234-abcd-123456789abc', toolAccess: request(), uid: 'S-1-5-21-1',
      userHome: 'C:\\Users\\u', homes: {codex: 'C:\\Users\\u\\.codex'}, worktree: 'C:\\w', ...extra,
    });
    const windows = build({hostPlatform: 'win32', temp: winInject()}), darwin = build({hostPlatform: 'darwin'});
    const env = Object.fromEntries(windows.env), names = windows.env.map(([name]) => name);
    assert.equal(env.TEMP, windows.scratch, platform);
    assert.equal(env.TMP, windows.scratch, platform);
    assert.deepEqual(names, [...names].sort(), platform);
    assert.deepEqual(darwin.env.map(([name]) => name), names.filter(name => name !== 'TEMP' && name !== 'TMP'), platform);
    // Codex always runs under the profile on Windows, so the context reports it in the grants and the conditions.
    for (const [context, expected] of [[windows, platform === 'codex'], [darwin, false]]) {
      assert.equal(context.grants.mechanisms.includes('codexProfile'), expected, platform);
      assert.equal(context.conditions.some(({mechanism}) => mechanism === 'codexProfile'), expected, platform);
    }
  }
});

test('windows filter leaves services and native requests alone', async () => {
  const {defaultEnvPresetCandidates, toolAccessReasons} = await toolAccess();
  const both = value => {
    const [windows, darwin] = ['win32', 'darwin'].map(hostOs => toolAccessReasons({role: tester, ...value, hostOs}));
    assert.deepEqual(windows, darwin, JSON.stringify(value));
    return windows;
  };
  for (const platform of ['codex', 'claude']) {
    for (const service of ['browser-cdp', chromium]) {
      assert.deepEqual(both({platform, route: 'bridge', toolAccess: request({services: [service]})}).reasons, []);
    }
    assert.deepEqual(both({platform, route: 'bridge', toolAccess: request({services: ['browser-playwright-firefox']})}), unverified);
    assert.deepEqual(both({platform, route: 'native', toolAccess: request({services: [chromium]})}).reasons, []);
    assert.deepEqual(both({platform, route: 'native', toolAccess: request()}), unverified);
  }
  // Platforms without a Windows list keep their own gates, including injected ones.
  const markers = [{path: 'go.mod', envPreset: 'go'}];
  for (const platform of ['gemini', 'grok']) {
    assert.deepEqual(both({platform, route: 'bridge', toolAccess: request()}), unverified);
    assert.deepEqual(defaultEnvPresetCandidates({platform, markers, hostOs: 'win32',
      policy: {toolAccessGates: {'env.go': {[platform]: 'pass'}}}}), ['go']);
  }
});

test('T6-posix-unchanged: darwin scratch strings are the same as before', async () => {
  const {buildToolContext, nativeScratchFor} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  assert.equal(nativeScratchFor(dispatchId, 'darwin'), '/private/tmp/arc-native-12345678');
  const context = buildToolContext({
    platform: 'codex', role: tester, dispatchId, toolAccess: request(), uid: 501, hostPlatform: 'darwin',
    userHome: '/fixture/u', homes: {codex: '/fixture/codex'}, worktree: '/fixture/w',
  });
  assert.equal(context.scratch, '/private/tmp/arc-bridge-12345678');
});

const linuxTemp = (overrides = {}) => ({tmpdir: () => '/t/link', realpath: () => '/t/real', isDirectory: () => true, ...overrides});

test('linux scratch roots use arcTempRoot', async () => {
  const {buildToolContext, nativeScratchFor} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  const build = temp => buildToolContext({
    platform: 'codex', role: tester, dispatchId, toolAccess: request(), uid: 501, hostPlatform: 'linux', temp,
    userHome: '/fixture/u', homes: {codex: '/fixture/codex'}, worktree: '/fixture/w',
  });
  assert.equal(build(linuxTemp()).scratch, '/t/real/arc-bridge-12345678');
  assert.equal(nativeScratchFor(dispatchId, 'linux', linuxTemp()), '/t/real/arc-native-12345678');
  assert.throws(() => build(linuxTemp({isDirectory: () => false})), {reasonCode: 'scratch_unverified'});
});

test('claude scratchParent on linux uses arcTempRoot', async () => {
  const {buildToolContext, TOOL_ACCESS_ADAPTERS} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  const build = (hostPlatform, temp) => buildToolContext({
    platform: 'claude', role: tester, dispatchId, toolAccess: request(), uid: 501, hostPlatform, temp,
    userHome: '/fixture/u', homes: {claude: '/fixture/claude'}, worktree: '/fixture/w',
  });
  const linux = build('linux', linuxTemp());
  assert.equal(linux.parent, '/t/real/claude-501');
  assert.equal(linux.scratch, '/t/real/claude-501/arc-bridge-12345678');
  assert.equal(TOOL_ACCESS_ADAPTERS.claude.scratchParent({uid: 501, platform: 'linux', temp: linuxTemp()}), '/t/real/claude-501');
  assert.throws(() => build('linux', linuxTemp({isDirectory: () => false})), {reasonCode: 'scratch_unverified'});
  const darwin = build('darwin');
  assert.equal(darwin.parent, '/private/tmp/claude-501');
  assert.equal(darwin.scratch, '/private/tmp/claude-501/arc-bridge-12345678');
});

test('win32 Claude scratch sits under the ARC temp root', async () => {
  const {buildToolContext, TOOL_ACCESS_ADAPTERS} = await toolAccess();
  const build = (hostPlatform, temp) => buildToolContext({
    platform: 'claude', role: tester, dispatchId: '12345678-abcd-1234-abcd-123456789abc', toolAccess: request(), uid: 501, hostPlatform, temp,
    userHome: 'C:\\Users\\u', homes: {claude: 'C:\\Users\\u\\.claude'}, worktree: 'C:\\w',
  });
  const windows = build('win32', winInject());
  assert.equal(windows.scratch, `${winTemp}\\arc-bridge-12345678`);
  assert.equal(windows.parent, null);
  assert.throws(() => build('win32', winInject({owned: () => false})), {reasonCode: 'scratch_unverified'});
  await withProcessPlatform('win32', () => {
    assert.equal(TOOL_ACCESS_ADAPTERS.claude.scratchRoot({id8: '12345678', uid: 'S-1', temp: winInject()}), windows.scratch);
    assert.equal(TOOL_ACCESS_ADAPTERS.claude.scratchParent({uid: 'S-1', temp: winInject()}), null);
  });
  assert.equal(build('darwin').scratch, '/private/tmp/claude-501/arc-bridge-12345678');
  assert.equal(build('darwin').parent, '/private/tmp/claude-501');
  assert.equal(build('linux', linuxTemp()).scratch, '/t/real/claude-501/arc-bridge-12345678');
});

test('T6-win32-scratch-paths: createScratch and removeScratch work in the real Windows Temp',
  {skip: process.platform !== 'win32' && 'requires a real Windows %TEMP%'}, async () => {
    const {nativeScratchFor, createScratch, removeScratch} = await toolAccess();
    const id = '00000000-0000-4000-8000-' + String(Date.now()).padStart(12, '0');
    let scratch, identity;
    try { scratch = nativeScratchFor(id); } catch (error) {
      assert.fail(`nativeScratchFor failed: reasonCode=${error.reasonCode} message=${error.message} tmpdir=${tmpdir()}`);
    }
    try {
      identity = await createScratch({scratch, parent: null, uid: undefined});
      assert.ok(identity, `createScratch returned no identity for ${scratch}`);
    } finally {
      const removed = await removeScratch(scratch, {identity});
      assert.equal(removed, true, `removeScratch failed for ${scratch}`);
    }
    await assert.rejects(stat(scratch), {code: 'ENOENT'}, `scratch still exists: ${scratch}`);
  });

async function withProcessPlatform(value, body) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', {...original, value});
  try { return await body(); } finally { Object.defineProperty(process, 'platform', original); }
}

test('T6-win32-scratch-paths: omitted platform uses process.platform for both Temp and join', async () => {
  const {TOOL_ACCESS_ADAPTERS, buildToolContext} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  const expected = `${winTemp}\\arc-bridge-12345678`;
  await withProcessPlatform('win32', () => {
    assert.equal(TOOL_ACCESS_ADAPTERS.codex.scratchRoot({id8: '12345678', uid: 'S-1', temp: winInject()}), expected);
    assert.equal(buildToolContext({
      platform: 'codex', role: tester, dispatchId, toolAccess: request(), uid: 'S-1', temp: winInject(),
      userHome: 'C:\\Users\\u', homes: {codex: 'C:\\Users\\u\\.codex'}, worktree: 'C:\\w',
    }).scratch, expected);
  });
  await withProcessPlatform('darwin', () => {
    assert.equal(TOOL_ACCESS_ADAPTERS.codex.scratchRoot({id8: '12345678', uid: 501}), '/private/tmp/arc-bridge-12345678');
  });
});

test('T6-win32-scratch-paths: real Windows scratchRoot without platform is a normalized win32 path',
  {skip: process.platform !== 'win32' && 'requires a real Windows %TEMP%'}, async () => {
    const {TOOL_ACCESS_ADAPTERS} = await toolAccess();
    let root;
    try { root = TOOL_ACCESS_ADAPTERS.codex.scratchRoot({id8: '12345678', uid: 'S-1'}); } catch (error) {
      assert.fail(`scratchRoot failed: reasonCode=${error.reasonCode} message=${error.message} tmpdir=${tmpdir()}`);
    }
    assert.equal(root, path.win32.normalize(root), `scratchRoot=${root}`);
    assert.ok(root.endsWith('\\arc-bridge-12345678'), `scratchRoot=${root}`);
  });
