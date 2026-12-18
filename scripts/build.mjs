import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const args = process.argv.slice(2);
for (const script of ['build-mcp.mjs', 'update-runtime-assets.mjs']) {
  const filename = fileURLToPath(new URL(script, import.meta.url));
  const result = spawnSync(process.execPath, [filename, ...args], {stdio: 'inherit'});
  if (result.error || result.signal || result.status !== 0) {
    if (result.error || result.signal) console.error(`${script}: ${result.error?.message ?? result.signal}`);
    process.exitCode = result.status ?? 1;
    break;
  }
}
