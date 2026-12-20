import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs, { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = fileURLToPath(new URL('../../', import.meta.url));
const devDependencies = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).devDependencies;
const script = path.join(project, 'scripts/vendor-fastmcp.mjs');
const bundle = 'vendor/fastmcp/fastmcp.mjs';
const licensesFile = 'vendor/fastmcp/LICENSES.txt';
const provenanceFile = 'vendor/fastmcp/provenance.json';

function temporaryRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-mcp-vendor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function vendorRoot(t, fastmcp = devDependencies.fastmcp, packageFiles) {
  const root = temporaryRoot(t);
  const modules = path.join(root, 'node_modules');
  if (packageFiles) {
    const fastmcpRoot = path.join(modules, 'fastmcp');
    fs.mkdirSync(fastmcpRoot, { recursive: true });
    fs.symlinkSync(path.join(project, 'node_modules/esbuild'), path.join(modules, 'esbuild'), 'dir');
    fs.writeFileSync(path.join(fastmcpRoot, 'package.json'), JSON.stringify({
      name: 'fastmcp', version: fastmcp, type: 'module', main: 'index.js', license: 'MIT',
    }));
    fs.writeFileSync(path.join(fastmcpRoot, 'index.js'), 'export const event = `id: ${1}\ndata: \n\n`;\n');
    for (const [name, content] of Object.entries(packageFiles)) {
      fs.writeFileSync(path.join(fastmcpRoot, name), content);
    }
  } else {
    fs.symlinkSync(path.join(project, 'node_modules'), modules, 'dir');
  }
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    devDependencies: { fastmcp, esbuild: devDependencies.esbuild },
  }));
  return root;
}

function runVendor(root, ...args) {
  return spawnSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' });
}

test('rejects non-exact devDependency version', t => {
  const result = runVendor(vendorRoot(t, '^4.30.26'));
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /vendor.*exact/i);
});

test('check detects bundle drift', t => {
  const root = vendorRoot(t);
  const generated = runVendor(root);
  assert.equal(generated.status, 0, generated.stderr);
  const current = runVendor(root, '--check');
  assert.equal(current.status, 0, current.stderr);

  fs.appendFileSync(path.join(root, bundle), '\n// tampered\n');
  const drift = runVendor(root, '--check');
  assert.equal(drift.status, 1, drift.stderr);
  assert.match(drift.stderr, /vendor/i);
});

test('provenance matches bundle sha256 and lists licenses', () => {
  const provenance = JSON.parse(fs.readFileSync(path.join(project, provenanceFile)));
  const sha256 = createHash('sha256').update(fs.readFileSync(path.join(project, bundle))).digest('hex');
  assert.deepEqual(provenance.bundle, { path: bundle, sha256 });

  const licenses = fs.readFileSync(path.join(project, licensesFile), 'utf8');
  const names = provenance.packages.map(({ name }) => name);
  assert.ok(names.includes('fastmcp'));
  assert.deepEqual(names, names.toSorted());
  for (const { name, license } of provenance.packages) {
    assert.ok(license.trim(), name);
    assert.ok(licenses.includes(name), name);
  }
});

test('uses the README license section when a package has no license file', t => {
  const root = vendorRoot(t, '4.30.26', {
    'README.md': '# FastMCP\r\n\r\n## lIcEnCe\r\n\r\nPermission  clause.\r\n\r\n### Attribution\r\nAuthor.\r\n\r\n## Usage\r\nExample.\r\n',
  });
  const result = runVendor(root);
  assert.equal(result.status, 0, result.stderr);
  const licenses = fs.readFileSync(path.join(root, licensesFile), 'utf8');
  assert.ok(licenses.includes('Permission  clause.\r\n\r\n### Attribution\r\nAuthor.'));
  assert.doesNotMatch(licenses, /## Usage|Example\./);
  const provenance = JSON.parse(fs.readFileSync(path.join(root, provenanceFile)));
  assert.equal(provenance.packages[0].licenseSource, 'README.md#lIcEnCe');
});

test('rejects packages without a license file or README license section', t => {
  const root = vendorRoot(t, '4.30.26', { 'README.md': '# FastMCP\n\n## Usage\nExample.\n' });
  const result = runVendor(root);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /vendor.*fastmcp@4\.30\.26.*license/i);
});

test('generated outputs strip trailing whitespace while preserving line endings and string values', async t => {
  const root = vendorRoot(t, '4.30.26', { COPYING: 'License text \t\r\nSecond line.\r\n' });
  const result = runVendor(root);
  assert.equal(result.status, 0, result.stderr);
  for (const name of [bundle, licensesFile, provenanceFile]) {
    for (const outputRoot of [root, project]) {
      assert.doesNotMatch(fs.readFileSync(path.join(outputRoot, name), 'utf8'), /[ \t]+(?=\r?$)/m, name);
    }
  }
  assert.ok(fs.readFileSync(path.join(root, licensesFile), 'utf8').includes('License text\r\nSecond line.\r\n'));
  const provenance = JSON.parse(fs.readFileSync(path.join(root, provenanceFile)));
  assert.equal(provenance.packages[0].licenseSource, 'COPYING');
  assert.equal(provenance.normalization.preserveLineEndings, true);
  const { event } = await import(pathToFileURL(path.join(root, bundle)));
  assert.equal(event, 'id: 1\ndata: \n\n');
});

test('bundle imports without node_modules', t => {
  const root = temporaryRoot(t);
  fs.copyFileSync(path.join(project, bundle), path.join(root, 'fastmcp.mjs'));
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { FastMCP } from './fastmcp.mjs';
    assert.equal(typeof FastMCP, 'function');
  `], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
