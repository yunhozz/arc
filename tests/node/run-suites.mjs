import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SERIAL = ['role-bridge-run.test.mjs', 'role-routing-dispatch.test.mjs'];
const root = fileURLToPath(new URL('../../', import.meta.url));
const names = readdirSync(new URL('.', import.meta.url))
  .filter(name => name.endsWith('.test.mjs'))
  .sort();
const missing = SERIAL.filter(name => !names.includes(name));
if (missing.length > 0) {
  console.error(`Missing serial test files: ${missing.join(', ')}`);
  process.exit(1);
}

const build = spawnSync(process.execPath, ['scripts/build.mjs'], {cwd: root, stdio: 'inherit'});
if (build.status !== 0 || build.signal || build.error) {
  console.error('Build failed; tests not run');
  process.exit(1);
}

const parallelFiles = names.filter(name => !SERIAL.includes(name)).map(name => `tests/node/${name}`);
const serialFiles = SERIAL.map(name => `tests/node/${name}`);
const extra = process.argv.slice(2);
const options = { cwd: root, stdio: 'inherit', env: {...process.env, ARC_MCP_SYSTEM: 'off'} };
const parallel = spawnSync(process.execPath, ['--test', ...extra, ...parallelFiles], options);
const serial = spawnSync(process.execPath, ['--test', ...extra, '--test-concurrency=1', ...serialFiles], options);

if ([parallel, serial].some(result => result.status !== 0 || result.signal || result.error)) {
  process.exitCode = 1;
}
