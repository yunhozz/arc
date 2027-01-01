import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {makeHomes} from './fixtures/watch/homes.mjs';
import {followWatch, parseWatchArgs} from '../../lib/watch/index.mjs';
import {resolveScope} from '../../lib/watch/scope.mjs';
import {createPairRecord} from '../../lib/runtime/pair-store.mjs';
import {pairRecord} from './pair-fixtures.mjs';

const snapshotModule = await import('../../lib/watch/snapshot.mjs').catch(() => ({}));
const apiModule = await import('../../lib/management/mcp-api.mjs').catch(() => ({}));
const managementModule = await import('../../lib/mcp/management.mjs').catch(() => ({}));
const {watchSnapshot} = snapshotModule;
const {watchEvents} = apiModule;
const {createManagementHandler} = managementModule;

const packageRoot = fileURLToPath(new URL('../../', import.meta.url));
const packageVersion = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8')).version;
const TIME = Date.parse('2026-11-11T12:00:00Z');
const NOW = TIME + 5000;
const iso = n => new Date(n).toISOString();
// Rollout folders are discovered by local calendar date.
const localDay = n => { const d = new Date(n); return [String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')]; };
const noGit = async () => null;
const message = (text, ms) => ({timestamp: iso(ms), type: 'event_msg',
  payload: {type: 'item_completed', item: {type: 'UserMessage', content: [{text}]}}});

function setup(t, messages, base = TIME) {
  const h = makeHomes(t);
  const cwd = path.join(h.root, 'repo');
  fs.mkdirSync(cwd);
  h.writeRollout(localDay(base), 'rollout-a.jsonl', [
    {timestamp: iso(base), type: 'session_meta', payload: {id: 'a', cwd, originator: 'codex-tui'}},
    ...messages,
  ], {mtime: base});
  const env = {HOME: h.userHome, CODEX_HOME: h.codexHome, CLAUDE_CONFIG_DIR: h.claudeHome};
  const snapshot = (extra = {}) => watchSnapshot({
    cwd, userHome: h.userHome, env, platforms: ['codex'], git: noGit, now: () => NOW, ...extra,
  });
  return {h, cwd, env, snapshot};
}

const threeMessages = [message('first', TIME), message('second', TIME + 1000), message('third', TIME + 2000)];

test('events equal arc watch --json events for the same fixture', async t => {
  const s = setup(t, threeMessages);
  await createPairRecord(s.h.userHome,pairRecord({createdAt:iso(TIME),updatedAt:iso(TIME),cwd:s.cwd,
    target:{realpath:s.cwd,gitCommonDir:path.join(s.cwd,'.git'),head:'a'.repeat(40)}}));
  const result = await s.snapshot();
  assert.equal(result.schema, 1);
  assert.deepEqual(result.platforms, ['codex']);
  assert.deepEqual(result.disabled, []);
  assert.equal(result.truncated, false);
  assert.equal(result.scope.kind, 'dir');

  class Output extends EventEmitter {
    text = '';
    write(chunk) { this.text += chunk; return true; }
  }
  const output = new Output();
  const controller = new AbortController();
  const scope = await resolveScope({dir: s.cwd, git: noGit});
  const homes = {codex: s.h.codexHome, claude: s.h.claudeHome, gemini: null, grok: null};
  const code = await followWatch(parseWatchArgs(['--json']).options, {
    output, error: {write() {}},
    userHome: s.h.userHome, cwd: s.cwd, env: {}, platforms: ['codex'], scope, homes, git: noGit, now: () => NOW,
    signal: controller.signal, setInterval() { controller.abort(); return 17; }, clearInterval() {},
  });
  assert.equal(code, 0);
  const [, ...lines] = output.text.trim().split('\n');
  assert.ok(result.events.length >= 3);
  assert.deepEqual(result.events, lines.map(line => JSON.parse(line)));
  assert.deepEqual(result.events.filter(event => event.kind === 'pair').map(event => event.pairEvent),['opened']);
});

test('arc_watch_events tool response events equal arc watch --json events', async t => {
  // The handler cannot inject now, so the fixture is anchored to the real clock (recent enough for the watch window).
  const base = Date.now() - 10000;
  const s = setup(t, [message('first', base), message('second', base + 1000), message('third', base + 2000)], base);
  class Output extends EventEmitter {
    text = '';
    write(chunk) { this.text += chunk; return true; }
  }
  const output = new Output();
  const controller = new AbortController();
  const scope = await resolveScope({dir: s.cwd, git: noGit});
  const homes = {codex: s.h.codexHome, claude: s.h.claudeHome, gemini: null, grok: null};
  const code = await followWatch(parseWatchArgs(['--json']).options, {
    output, error: {write() {}},
    userHome: s.h.userHome, cwd: s.cwd, env: {}, platforms: ['codex'], scope, homes, git: noGit, now: () => base + 5000,
    signal: controller.signal, setInterval() { controller.abort(); return 17; }, clearInterval() {},
  });
  assert.equal(code, 0);
  const [, ...lines] = output.text.trim().split('\n');
  const expected = lines.map(line => JSON.parse(line));

  // Path 1: real createManagementHandler with the real mcp-api.mjs. Neither git nor now can be injected there.
  const handler = createManagementHandler({
    readConfig: () => ({enabled: true, homes: {claude: s.h.claudeHome}, env: s.env, packageVersion, packageRoot}),
    userHome: s.h.userHome,
    loadManagement: async () => apiModule,
    serverState: () => ({pid: 1, startedAt: iso(TIME), port: 1, enabled: true, registrations: {}}),
    loadedRuntimeHash: () => null,
  });
  const response = await handler('arc_watch_events', {platform: 'claude', cwd: s.cwd, input: {platforms: ['codex']}});
  assert.equal(response.isError, false);
  const body = JSON.parse(response.content[0].text);
  assert.equal(body.exitCode, 0);
  const actual = body.result.events;

  // Normalization (clock-dependent values only; real events keep kind, text, sessionId, ts, etc.):
  //  - observedAt of every event is the read time (real clock here vs injected now) -> '<observed>'
  //  - ts of the startup notice (text 'live') is the read time too -> '<live-ts>'
  const normalize = events => events.map(({observedAt, ...event}) =>
    ({...event, observedAt: '<observed>', ...(event.kind === 'notice' && event.text === 'live' ? {ts: '<live-ts>'} : {})}));
  assert.ok(actual.length >= 4, JSON.stringify(actual));
  assert.equal(actual.filter(event => event.kind === 'notice' && event.text === 'live').length, 1);
  assert.deepEqual(normalize(actual), normalize(expected));

  // Proof the tool path is exercised: a tampered watchEvents result makes the same comparison fail.
  const tampered = createManagementHandler({
    readConfig: () => ({enabled: true, homes: {claude: s.h.claudeHome}, env: s.env, packageVersion, packageRoot}),
    userHome: s.h.userHome,
    loadManagement: async () => ({...apiModule, watchEvents: async args => {
      const out = await apiModule.watchEvents(args);
      return {...out, result: {...out.result, events: out.result.events.slice(1)}};
    }}),
    serverState: () => ({pid: 1, startedAt: iso(TIME), port: 1, enabled: true, registrations: {}}),
    loadedRuntimeHash: () => null,
  });
  const bad = JSON.parse((await tampered('arc_watch_events', {platform: 'claude', cwd: s.cwd, input: {platforms: ['codex']}})).content[0].text);
  assert.notDeepEqual(normalize(bad.result.events), normalize(expected));
});

test('since filters ts > since, and cursor rules', async t => {
  const s = setup(t, threeMessages);
  const all = await s.snapshot();
  assert.equal(all.cursor, iso(NOW), 'cursor is the largest event ts');
  assert.equal(all.cursor, all.events.map(event => event.ts).sort().at(-1));

  const since = iso(TIME + 1000);
  const filtered = await s.snapshot({since});
  assert.ok(filtered.events.length > 0);
  for (const event of filtered.events) assert.ok(Date.parse(event.ts) > Date.parse(since), event.ts);
  assert.ok(filtered.events.some(event => event.text === 'third'));
  assert.ok(!filtered.events.some(event => event.text === 'second'));
  assert.equal(filtered.cursor, iso(NOW));

  const later = iso(NOW + 60000);
  const none = await s.snapshot({since: later});
  assert.deepEqual(none.events, []);
  assert.equal(none.cursor, later, 'no events keeps the input since');

  const empty = await s.snapshot({platforms: []});
  assert.deepEqual(empty.events, []);
  assert.equal(empty.cursor, null, 'no events and no since gives null');
});

test('100,000-char truncation drops oldest and sets truncated', async t => {
  const big = 'x'.repeat(1000);
  const many = Array.from({length: 200}, (_, i) => message(`${String(i).padStart(3, '0')} ${big}`, TIME + i));
  const s = setup(t, many);
  const result = await s.snapshot({tail: 200});
  assert.equal(result.truncated, true);
  assert.ok(JSON.stringify(result).length <= 100000);
  assert.ok(result.events.length > 0 && result.events.length < 200);
  const texts = result.events.filter(event => event.kind === 'user').map(event => event.text);
  assert.ok(texts.at(-1).startsWith('199 '), 'newest events are kept');
  assert.ok(!texts.some(text => text.startsWith('000 ')), 'oldest events are dropped');
  assert.equal(result.cursor, result.events.map(event => event.ts).sort().at(-1));
});

test('invalid cwd returns management_threw', async t => {
  const s = setup(t, threeMessages);
  const handler = createManagementHandler({
    readConfig: () => ({enabled: true, homes: {claude: s.h.claudeHome}, env: s.env, packageVersion, packageRoot}),
    userHome: s.h.userHome,
    loadManagement: async () => apiModule,
    serverState: () => ({pid: 1, startedAt: iso(TIME), port: 1, enabled: true, registrations: {}}),
    loadedRuntimeHash: () => null,
  });
  for (const cwd of [path.join(s.h.root, 'missing'), 'relative/dir']) {
    const response = await handler('arc_watch_events', {platform: 'claude', cwd});
    assert.equal(response.isError, true, cwd);
    assert.equal(JSON.parse(response.content[0].text).serverError.code, 'management_threw', cwd);
  }
  const ok = await handler('arc_watch_events', {platform: 'claude', cwd: s.cwd, input: {platforms: ['codex']}});
  assert.equal(ok.isError, false);
  assert.equal(JSON.parse(ok.content[0].text).exitCode, 0);
});

test('invalid tail, since, key or platform returns invalid_request', async t => {
  const s = setup(t, threeMessages);
  const bad = [{tail: -1}, {tail: 201}, {tail: 1.5}, {tail: '5'}, {since: 'yesterday'}, {since: '2026-13-45T00:00:00Z'},
    {since: 20260101}, {foo: 1}, {platforms: ['nope']}, {platforms: 'codex'}, {platforms: [1]}, {verbose: 'yes'}, []];
  for (const input of bad) {
    const response = await watchEvents({cwd: s.cwd, env: s.env, userHome: s.h.userHome, input});
    assert.equal(response.exitCode, 2, JSON.stringify(input));
    assert.equal(response.result.decision, 'deny', JSON.stringify(input));
    assert.equal(response.result.reasonCode, 'invalid_request', JSON.stringify(input));
    assert.equal(typeof response.result.message, 'string');
  }
  await assert.rejects(watchSnapshot({cwd: s.cwd, userHome: s.h.userHome, env: s.env, git: noGit, tail: 999}),
    error => error.code === 'invalid_request');
  const valid = await watchEvents({cwd: s.cwd, env: s.env, userHome: s.h.userHome,
    input: {platforms: ['codex'], tail: 0, since: '2026-11-11T12:00:00.000Z', verbose: false}});
  assert.equal(valid.exitCode, 0);
  assert.equal(valid.result.schema, 1);
});

test('file changes keep the same JSON fields without line counts', async t => {
  const s = setup(t, [{timestamp: iso(TIME), type: 'event_msg', payload: {type: 'item_completed', item: {
    type: 'FileChange', changes: {'/a': {type: 'update', unified_diff: '@@ -1 +1 @@\n-a\n+b\n'}},
  }}}]);
  const event = (await s.snapshot()).events.find(({kind}) => kind === 'file_change');
  assert.deepEqual(Object.keys(event).sort(),
    ['cwd', 'kind', 'label', 'observedAt', 'origin', 'paths', 'platform', 'sessionId', 'source', 'ts', 'v']);
});

test('the snapshot lists worktree files without reading their contents', async t => {
  const s = setup(t, [message('hello', TIME)]), cwd = fs.realpathSync(s.cwd), open = fsp.open;
  fs.writeFileSync(path.join(cwd, 'a'), '1\n');
  let listed = 0;
  const read = [];
  t.mock.method(fsp, 'open', function (file, ...args) { read.push(String(file)); return open.call(this, file, ...args); });
  await s.snapshot({git: async (dir, args) => args[0] === 'ls-files' ? (listed++, 'a\0')
    : args.includes('--show-toplevel') ? cwd : null});
  assert.ok(listed > 0);
  assert.deepEqual(read.filter(file => path.dirname(file) === cwd), []);
});
