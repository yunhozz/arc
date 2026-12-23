import fs from 'node:fs';
import path from 'node:path';

// Creates a fake npm package with `source` as its CommonJS bin/npm-cli.js and returns the folder to put on PATH.
// POSIX: <root>/npm and the link <root>/bin/npm that points to the CLI file.
// win32: <root>/bin/node_modules/npm and no link.
export function writeFakeNpm(root, source) {
  const windows = process.platform === 'win32';
  const binDir = path.join(root, 'bin');
  const pkg = windows ? path.join(binDir, 'node_modules', 'npm') : path.join(root, 'npm');
  const cli = path.join(pkg, 'bin', 'npm-cli.js');
  fs.mkdirSync(path.dirname(cli), {recursive: true});
  fs.mkdirSync(binDir, {recursive: true});
  fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"npm"}');
  fs.writeFileSync(cli, source);
  if (!windows) fs.symlinkSync(cli, path.join(binDir, 'npm'));
  return {binDir, cli};
}
