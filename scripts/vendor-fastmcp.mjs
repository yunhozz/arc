import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const bundlePath = 'vendor/fastmcp/fastmcp.mjs';
const licensePath = 'vendor/fastmcp/LICENSES.txt';
const provenancePath = 'vendor/fastmcp/provenance.json';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const trailingWhitespace = /[ \t]+(?=\r?$)/gm;
const mixedIndentation = /^[ \t]* \t[ \t]*/gm;
const normalization = {
  text: 'strip-trailing-horizontal-whitespace-v1',
  pattern: trailingWhitespace.source,
  flags: trailingWhitespace.flags,
  preserveLineEndings: true,
  bundle: {
    templateLiterals: 'lowered by esbuild before whitespace normalization',
    mixedIndentation: 'replace tabs in leading indentation containing a space before a tab',
    pattern: mixedIndentation.source,
    flags: mixedIndentation.flags,
  },
};

function verifyVersions(root) {
  const { devDependencies } = readJson(path.join(root, 'package.json'));
  for (const name of ['fastmcp', 'esbuild']) {
    const version = devDependencies?.[name];
    if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
      throw new Error(`${name} must have an exact devDependency version`);
    }
    const installed = readJson(path.join(root, 'node_modules', name, 'package.json'));
    if (installed.version !== version) {
      throw new Error(`${name} ${installed.version} differs from the exact devDependency version ${version}`);
    }
  }
}

function readmeLicense(packageRoot, files) {
  for (const file of files.filter(name => /^readme/i.test(name))) {
    const readme = fs.readFileSync(path.join(packageRoot, file), 'utf8');
    const headings = [...readme.matchAll(/^ {0,3}(#{1,6})[ \t]+([^\r\n]+)(?:\r?\n|$)/gm)];
    for (const [index, heading] of headings.entries()) {
      const title = heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim();
      if (!/^licen[cs]e$/i.test(title)) continue;
      const next = headings.find((candidate, i) => i > index && candidate[1].length <= heading[1].length);
      const source = readme.slice(heading.index + heading[0].length, next?.index);
      if (source.trim()) return { source, licenseSource: `${file}#${title}` };
    }
  }
}

function bundledLicenses(inputs, workingDir) {
  const packageRoots = new Set();
  for (const input of Object.keys(inputs)) {
    const parts = input.split('/');
    const index = parts.lastIndexOf('node_modules');
    if (index < 0) continue;
    const components = parts[index + 1].startsWith('@') ? 2 : 1;
    packageRoots.add(path.resolve(workingDir, parts.slice(0, index + 1 + components).join('/')));
  }

  const licenses = [];
  for (const packageRoot of packageRoots) {
    const { name, version, license } = readJson(path.join(packageRoot, 'package.json'));
    if (typeof license !== 'string' || !license.trim()) {
      throw new Error(`${name}@${version} has no package.json license text`);
    }
    const files = fs.readdirSync(packageRoot, { withFileTypes: true })
      .filter(entry => entry.isFile())
      .map(entry => entry.name).sort();
    const licenseFiles = files.filter(name => /^(?:licen[cs]e|copying)/i.test(name));
    const text = licenseFiles.length ? {
      source: licenseFiles.map(file => fs.readFileSync(path.join(packageRoot, file), 'utf8')).join('\n\n'),
      licenseSource: licenseFiles.join(', '),
    } : readmeLicense(packageRoot, files);
    if (!text) throw new Error(`${name}@${version} has no license file or README license section`);
    licenses.push({ metadata: { name, version, license, licenseSource: text.licenseSource }, source: text.source });
  }
  licenses.sort((a, b) => {
    const left = a.metadata;
    const right = b.metadata;
    if (left.name !== right.name) return left.name < right.name ? -1 : 1;
    if (left.version !== right.version) return left.version < right.version ? -1 : 1;
    return 0;
  });
  return licenses;
}

try {
  const rootOption = process.argv.indexOf('--root');
  const root = rootOption < 0 ? fileURLToPath(new URL('../', import.meta.url)) : path.resolve(process.argv[rootOption + 1]);
  verifyVersions(root);
  const modules = fs.realpathSync(path.join(root, 'node_modules'));
  const workingDir = path.dirname(modules);
  const { build } = await import(pathToFileURL(path.join(modules, 'esbuild/lib/main.js')));
  const { outputFiles, metafile } = await build({
    absWorkingDir: workingDir,
    stdin: { contents: "export * from 'fastmcp';", resolveDir: workingDir },
    bundle: true,
    platform: 'node',
    target: 'node22',
    // Keep whitespace in template values out of the generated source's line endings.
    supported: { 'template-literal': false },
    format: 'esm',
    outfile: bundlePath,
    write: false,
    metafile: true,
    external: ['effect', 'sury', '@valibot/to-json-schema'],
    banner: { js: "import{createRequire as __cr}from'node:module';const require=__cr(import.meta.url);" },
  });

  const bundle = Buffer.from(outputFiles[0].text.replace(trailingWhitespace, '')
    .replace(mixedIndentation, indent => indent.replaceAll('\t', ' ')));
  const licenses = bundledLicenses(metafile.inputs, workingDir);
  const provenance = {
    bundle: { path: bundlePath, sha256: createHash('sha256').update(bundle).digest('hex') },
    normalization,
    packages: licenses.map(({ metadata }) => metadata),
  };
  const expected = new Map([
    [bundlePath, bundle],
    [licensePath, Buffer.from(licenses.map(({ metadata, source }) =>
      `=== ${metadata.name}@${metadata.version} (${metadata.license}) ===\n\n${source}`).join('\n\n')
      .replace(trailingWhitespace, ''))],
    [provenancePath, Buffer.from(JSON.stringify(provenance, null, 2) + '\n')],
  ]);

  const check = process.argv.includes('--check');
  if (check) {
    const destination = path.join(root, 'vendor/fastmcp');
    const files = fs.existsSync(destination) ? fs.readdirSync(destination, { withFileTypes: true }) : [];
    if (files.length !== expected.size || files.some(file =>
      !file.isFile() || !expected.has(`vendor/fastmcp/${file.name}`))) {
      throw new Error('vendored fastmcp file list differs from the generated file list');
    }
    for (const [name, contents] of expected) {
      if (!fs.readFileSync(path.join(root, name)).equals(contents)) {
        throw new Error(`${name} differs from the generated file`);
      }
    }
  } else {
    fs.mkdirSync(path.join(root, 'vendor/fastmcp'), { recursive: true });
    for (const [name, contents] of expected) fs.writeFileSync(path.join(root, name), contents);
  }

  console.log(`Vendored fastmcp ${check ? 'verified' : 'generated'} (${bundle.length} bytes, ${licenses.length} packages)`);
} catch (error) {
  console.error(`vendor-fastmcp: ${error.message}`);
  process.exitCode = 1;
}
