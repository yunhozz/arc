import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fixture from './fixtures/runtime-exports.json' with {type: 'json'};
import {RUNTIME_MODULE_PATHS} from '../../lib/installer/runtime-assets.mjs';

const names = RUNTIME_MODULE_PATHS.map(name => name.slice('lib/runtime/'.length));
const urlOf = name => new URL(`../../lib/runtime/${name}`, import.meta.url).href;

test('runtime export fixture covers the 40 installed modules', () => {
  assert.equal(fixture.version, 1);
  assert.equal(names.length, 40);
  assert.deepEqual(Object.keys(fixture.modules).sort(), [...names].sort());
});

test('runtime modules keep their export names', async () => {
  await import(urlOf('cli.mjs')); // load the cycles through the real entry first
  for (const name of names) {
    assert.deepEqual(Object.keys(await import(urlOf(name))).sort(), fixture.modules[name].exports, name);
  }
});

for (const name of names) {
  test(`${name} keeps its standalone import result`, () => {
    const code = `try{await import(${JSON.stringify(urlOf(name))})}catch(error){console.log(error?.code??error?.name);process.exitCode=1}`;
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', code],
      {encoding: 'utf8', env: {...process.env, NODE_OPTIONS: ''}});
    const expected = fixture.modules[name].standalone;
    if (expected !== 'ok') {
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stdout.trim(), expected);
      return;
    }
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
  });
}
