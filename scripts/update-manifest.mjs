import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const i = process.argv.indexOf('--root');
const root = i < 0 ? fileURLToPath(new URL('../', import.meta.url)) : path.resolve(process.argv[i + 1]);
const manifest = path.join(root, 'MANIFEST.sha256');
const generatedPrefixes = ['lib/runtime/', 'lib/mcp/', 'shared/skill/runtime/'];

function missingGeneratedOutput() {
  if (process.argv.includes('--prune-generated') || !fs.existsSync(manifest)) return;
  const entries = fs.readFileSync(manifest, 'utf8').split(/\r?\n/)
    .map(line => /^[a-fA-F0-9]{64}  (.+)$/.exec(line)?.[1]).filter(Boolean);
  for (const prefix of generatedPrefixes) {
    const missing = entries.find(name => name.startsWith(prefix) &&
      !fs.statSync(path.join(root, name), {throwIfNoEntry: false})?.isFile());
    if (missing) return missing;
  }
}

const missing = missingGeneratedOutput();
if (missing) {
  console.error(`generated output missing: ${missing}; run scripts/build.mjs`);
  process.exitCode = 1;
} else {
  await updateManifest();
}

async function updateManifest() {
  const {renderManifest,SOURCE_ONLY_FILES} = await import('../lib/installer/manifest.mjs');
  const mutable = new Set(['codex/skill/models.toml', 'claude/skill/models.toml', 'gemini/skill/models.toml', 'grok/skill/models.toml']);
  const excluded = new Set(['.DS_Store', '__pycache__', 'build']);
  const files = new Map();
  function visit(relative) {
    const filename = path.join(root, relative);
    let stat;try { stat = fs.lstatSync(filename); } catch (error) { if(error.code==='ENOENT')return;throw error; }
    if (stat.isSymbolicLink()) throw new Error(`Protected payload contains symlink: ${relative}`);
    if (SOURCE_ONLY_FILES.has(relative)) {
      const label = SOURCE_ONLY_FILES.get(relative);
      if (!stat.isFile()) throw new Error(`${label} must be a regular file`);
      return;
    }
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(filename).sort()) if (!excluded.has(name)) visit(`${relative}/${name}`);
    } else if (stat.isFile() && !mutable.has(relative)) files.set(relative,fs.readFileSync(filename));
    else if (!stat.isFile()) throw new Error(`Protected payload is not regular: ${relative}`);
  }
  for (const entry of ['install.command', 'install.cmd', 'package.json', 'bin', 'lib', 'native/binding.c','native/binding_win.c', 'native/launcher_win.c', 'native/sandbox_linux.c', 'native/binding.gyp', 'scripts', 'vendor', 'prebuilds', 'shared/skill', 'codex/skill', 'codex/agents', 'claude/skill', 'claude/agents', 'gemini', 'grok']) visit(entry);
  const content = renderManifest(files);
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(manifest) || !fs.readFileSync(manifest).equals(content)) { console.error('Protected payload manifest is stale'); process.exitCode = 1; }
    else console.log(`Protected payload manifest verified (${files.size} files)`);
  } else { fs.writeFileSync(manifest, content); console.log(`Updated manifest (${files.size} files)`); }
}
