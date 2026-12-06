import assert from 'node:assert/strict';
import {lstat, mkdir, mkdtemp, readFile, rmdir, symlink, unlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';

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

test('DEFAULT_TESTER_ACCESS is a frozen loopback-only grant', async () => {
  const {DEFAULT_TESTER_ACCESS, validateToolAccess} = await toolAccess();
  assert.deepEqual(DEFAULT_TESTER_ACCESS, request({network: 'loopback'}));
  assert.ok(Object.isFrozen(DEFAULT_TESTER_ACCESS));
  for (const value of Object.values(DEFAULT_TESTER_ACCESS)) {
    if (Array.isArray(value)) assert.ok(Object.isFrozen(value));
  }
  assert.deepEqual(validateToolAccess(tester, DEFAULT_TESTER_ACCESS), DEFAULT_TESTER_ACCESS);
});

test('defaultTesterAccess applies only to bridge arc_tester', async () => {
  const {DEFAULT_TESTER_ACCESS, defaultTesterAccess} = await toolAccess();
  assert.equal(typeof defaultTesterAccess, 'function');
  assert.deepEqual(defaultTesterAccess({role: tester, route: 'bridge'}), {access: DEFAULT_TESTER_ACCESS});
  assert.deepEqual(defaultTesterAccess({role: tester, route: 'native'}), {reason: 'route_native'});
  assert.deepEqual(defaultTesterAccess({role: impl, route: 'bridge'}), {reason: 'role_excluded'});
});

test('default tester access gates by platform', async () => {
  const {DEFAULT_TESTER_ACCESS, toolAccessReasons} = await toolAccess();
  assert.ok(DEFAULT_TESTER_ACCESS);
  const evaluate = platform => toolAccessReasons({
    platform, role: tester, route: 'bridge', toolAccess: DEFAULT_TESTER_ACCESS,
  });
  assert.deepEqual(evaluate('claude'), {reasons: [], conditions: []});
  const codex = evaluate('codex');
  assert.deepEqual(codex.reasons, []);
  assert.ok(codex.conditions.some(({mechanism}) => mechanism === 'codexProfile'));
  for (const platform of ['gemini', 'grok']) {
    assert.deepEqual(evaluate(platform).reasons, ['permission_scope_unverified'], platform);
  }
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
    platform: 'codex', role: tester, route: 'bridge', toolAccess: request({network}), policy: {toolAccessGates},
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
    assert.deepEqual(toolAccessReasons({platform, role: tester, route: 'bridge', toolAccess: request({network})}),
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
      io: {access: async () => {}, resolveGlobalPlaywright: () => ({version: PLAYWRIGHT_MEASURED_VERSION})},
    };
    assert.deepEqual(await toolAccessPreflight({...context, route: 'bridge'}),
      {reason: 'permission_scope_unverified', unavailable: []}, platform);
    assert.equal(await toolAccessPreflight({...context, route: 'native'}), null, platform);
  }
});

test('nativeScratchFor and protectedWriteOverlap', async () => {
  const {buildToolContext, nativeScratchFor, protectedWriteOverlap} = await toolAccess();
  const dispatchId = '12345678-abcd-1234-abcd-123456789abc';
  assert.equal(nativeScratchFor(dispatchId), '/private/tmp/arc-native-12345678');
  const forbidden = {write: [{path: '/fixture/protected', kind: 'dir'}]};
  assert.equal(protectedWriteOverlap(forbidden, '/fixture/protected/subdir'), true);
  assert.equal(protectedWriteOverlap(forbidden, '/fixture'), true);
  assert.equal(protectedWriteOverlap(forbidden, '/fixture/protected-other'), false);
  assert.throws(() => buildToolContext({
    platform: 'codex', role: tester, dispatchId, toolAccess: request({services: [chromium]}),
    userHome: '/fixture/user-home', worktree: '/fixture/worktree',
    homes: {codex: '/private/tmp/arc-host-12345678/protected'},
  }), {message: 'Host service directory overlaps a protected path', reasonCode: 'permission_scope_unverified'});
});

test('always-on grants apply only where scratch and env.base/env.caches pass', async () => {
  const {effectiveGrants, toolAccessPreflight} = await toolAccess();
  for (const platform of ['grok', 'gemini']) assert.equal(effectiveGrants(platform, tester, null), null);
  for (const platform of ['codex', 'claude']) {
    assert.equal(effectiveGrants(platform, 'arc_scouter', null), null);
    const grants = effectiveGrants(platform, tester, null);
    assert.deepEqual(grants.envPresets, ['base', 'caches']);
    assert.deepEqual(grants.mechanisms, ['scratch', 'env.base', 'env.caches']);
    assert.equal(await toolAccessPreflight({platform, role: tester, grants}), null);
  }
});

test('Claude domains stays conditional with the measured read denials', async () => {
  const {toolAccessReasons} = await toolAccess();
  assert.deepEqual(toolAccessReasons({platform: 'claude', role: tester, route: 'bridge',
    toolAccess: request({network: 'domains', domains: ['example.com']})}), {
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
    io: {resolveGlobalPlaywright: () => null},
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
  assert.deepEqual(Object.keys(TOOL_ENV_PRESETS), ['base', 'caches', 'ci', 'daemon-off', 'polling']);
  for (const values of Object.values(TOOL_ENV_PRESETS)) {
    assert.ok(Object.isFrozen(values));
    for (const [key, value] of Object.entries(values)) {
      assert.match(key, /^[A-Za-z_][A-Za-z0-9_]*$/);
      assert.equal(keys.has(key), false, key);
      assert.match(value, /^(?:<S>[^<>]*|[^<>]+)$/);
      keys.add(key);
    }
  }
});

test('FORBIDDEN is the single source', async () => {
  const {FORBIDDEN, resolveForbidden, TOOL_PATHS, TOOL_UNIX_SOCKETS} = await toolAccess();
  const homes = {codex: '/cli/codex', claude: '/cli/claude', grok: '/cli/grok', gemini: '/cli/gemini'};
  const args = {worktree: '/w', userHome: '/u', homes, env: {SSH_AUTH_SOCK: '/tmp/ssh.sock'}};
  const resolved = resolveForbidden(args);
  for (const path of ['/w/.git', '/w/.codex', ...Object.values(homes)]) {
    assert.ok(resolved.write.some(entry => entry.path === path && entry.kind === 'dir'), path);
  }
  for (const path of Object.values(homes)) assert.ok(resolved.readWhenExternal.some(entry => entry.path === path));
  assert.ok(resolved.sockets.includes('/var/run/docker.sock'));
  assert.ok(resolved.sockets.includes('/tmp/ssh.sock'));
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
      'home and ~/Library reads denied (MI-A); files outside home such as /etc remain readable through file://; concurrent loopback dispatches can connect to the unauthenticated CDP port (R-1)');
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
  const hostDir = '/private/tmp/arc-host-01234567';
  const build = protectedHome => buildToolContext({
    platform: 'codex', role: tester, dispatchId: '01234567-1111-4111-8111-111111111111',
    toolAccess: request({services: ['browser-cdp']}), uid: 501, userHome: '/users/test',
    homes: {codex: protectedHome}, worktree: '/worktree',
  });
  for (const [name, home] of [
    ['protected path contains host directory', '/private/tmp'],
    ['host directory contains protected path', hostDir + '/codex'],
  ]) {
    await t.test(name, () => {
      assert.throws(() => build(home), {reasonCode: 'permission_scope_unverified'});
    });
  }
  assert.equal(build(hostDir + '-sibling').hostDir, hostDir);
});
