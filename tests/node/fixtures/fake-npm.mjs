import fs from 'node:fs';
import path from 'node:path';

// Creates <root>/npm/package.json, <root>/npm/bin/npm-cli.js (CommonJS `source`)
// and the link <root>/bin/npm that points to the CLI file.
export function writeFakeNpm(root, source) {
  const pkg = path.join(root, 'npm');
  const cli = path.join(pkg, 'bin', 'npm-cli.js');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(path.dirname(cli), {recursive: true});
  fs.mkdirSync(binDir, {recursive: true});
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"npm"}');
  fs.writeFileSync(cli, source);
  fs.symlinkSync(cli, path.join(binDir, 'npm'));
  return {binDir, cli};
}
