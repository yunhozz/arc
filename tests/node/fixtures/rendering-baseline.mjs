import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readAgentTemplate} from './agent-source.mjs';
import * as api from '../../../lib/installer/plan.mjs';
import * as targets from '../../../lib/installer/targets.mjs';
import {renderAgentProfile} from '../../../lib/prompts/render.mjs';
import {openRoot} from '../../../lib/safe-fs/index.mjs';
import {loadNative} from '../../../lib/safe-fs/native.mjs';

const platforms = ['codex', 'claude'];
const roles = ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer'];
const languages = ['en', 'ko'];
const skipGlobalOptions = [false, true];
const fixturePath = fileURLToPath(new URL('./rendering-baseline.json', import.meta.url));
const currentRegistryPath = new URL('../../../lib/prompts/agent-fragments.json', import.meta.url);

export function payload() {
  const files = new Map(), modelInputs = {};
  for (const platform of platforms) {
    const models = fs.readFileSync(new URL(`../../../${platform}/skill/models.toml`, import.meta.url));
    const profiles = new Map();
    for (const role of roles) {
      const name = `arc-${role}.${platform === 'codex' ? 'toml' : 'md'}`;
      profiles.set(name, readAgentTemplate(platform, name));
    }
    files.set(`${platform}/skill/SKILL.md`, Buffer.from('ARC payload\n{{ARC_OUTPUT_LANGUAGE_POLICY}}\n\n{{ARC_RUN_MODE_POLICY}}'));
    files.set(`${platform}/skill/models.toml`, models);
    const commitPath = `${platform}/skill/references/commit.md`;
    files.set(commitPath, fs.readFileSync(new URL(`../../../${commitPath}`, import.meta.url)));
    modelInputs[platform] = {models, profiles};
  }
  files.set('shared/skill/runtime/git-query.mjs', fs.readFileSync(new URL('../../../shared/skill/runtime/git-query.mjs', import.meta.url)));
  const agentRegistry = JSON.parse(fs.readFileSync(currentRegistryPath, 'utf8'));
  return {packageRoot: '/verified-package', files, modelInputs, agentRegistry, snapshot: new Map()};
}

// Capture public output bytes and iteration order; normalize only the temporary
// HOME so the baseline is independent of the fixture.
export function renderingDigest({home, platform, language, skipGlobal}) {
  const native = loadNative({artifactDirectory: 'build/native'});
  const safeFs = {openRoot: p => openRoot(p, {native})};
  const target = targets.resolveTarget(platform, {userHome: home, env: {}});
  const limitsPreview = api.previewLimits({target, safeFs});
  const languagePreview = api.previewLanguage({target, safeFs});
  const result = api.buildInstallPlan({
    payload: payload(),
    target: targets.resolveTarget(platform, {userHome: home, env: {}, cwd: home}),
    safeFs, language, skipGlobal, limitsPreview, languagePreview,
    limits: {max_total_subagents: 2, max_concurrent_subagents: 9},
    concurrentExplicit: true,
  });
  const normalize = value => value.replaceAll(home, '<HOME>');
  const buffers = entries => [...entries].map(([name, bytes]) => {
    assert.ok(Buffer.isBuffer(bytes), name);
    return [name, normalize(bytes.toString())];
  });
  const observed = {
    models: normalize(result.generated.models.toString()),
    profiles: buffers(result.generated.profiles),
    skill: buffers(result.generated.skill),
    globalChanges: result.globalChanges.map(({path, original, content, action}) => ({
      path: normalize(path), original, content: normalize(content.toString()), action,
    })),
    summary: result.summary.map(normalize),
    snapshot: [...result.snapshot].map(([name, metadata]) => [normalize(name), metadata]),
    managedPaths: result.managedPaths.map(normalize),
    externalPaths: result.externalPaths,
  };
  return createHash('sha256').update(JSON.stringify(observed)).digest('hex');
}

function reportProfileBytes(basePath) {
  const baseRegistry = JSON.parse(fs.readFileSync(basePath, 'utf8'));
  const currentRegistry = JSON.parse(fs.readFileSync(currentRegistryPath, 'utf8'));
  for (const platform of ['claude', 'codex', 'gemini', 'grok']) {
    const extension = platform === 'codex' ? 'toml' : 'md';
    for (const role of roles) {
      const name = `arc-${role}.${extension}`;
      const profilePath = `${platform}/agents/${name}`;
      const template = readAgentTemplate(platform, name);
      const base = renderAgentProfile(profilePath, template, baseRegistry).length;
      const current = renderAgentProfile(profilePath, template, currentRegistry).length;
      const pct = ((current - base) * 100 / base).toFixed(2);
      console.log(`${platform} ${role} ${base} ${current} ${pct}%`);
      if (current * 100 > base * 102) process.exitCode = 1;
    }
  }
}

function main([mode, ...args]) {
  if (mode === '--profile-bytes' && args.length === 1 && args[0] && !args[0].startsWith('--')) {
    reportProfileBytes(args[0]);
    return;
  }
  const fixtureOverride = args.length === 2 && args[0] === '--fixture' && args[1] && !args[1].startsWith('--');
  if (!['--write', '--diff'].includes(mode) || (args.length && !fixtureOverride)) {
    throw new Error('Usage: rendering-baseline.mjs --write | --diff [--fixture <path>] | --profile-bytes <base-fragments.json>');
  }
  const file = fixtureOverride ? args[1] : fixturePath;
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'arc-rendering-home-')));
  const digests = {};
  try {
    for (const platform of platforms) {
      for (const language of languages) {
        for (const skipGlobal of skipGlobalOptions) {
          digests[`${platform}:${language}:${skipGlobal}`] = renderingDigest({home, platform, language, skipGlobal});
        }
      }
    }
  } finally {
    fs.rmSync(home, {recursive: true, force: true});
  }
  if (mode === '--write') {
    fs.writeFileSync(file, JSON.stringify({version: 1, digests}, null, 2) + '\n');
    return;
  }
  const previous = JSON.parse(fs.readFileSync(file, 'utf8')).digests;
  for (const key of new Set([...Object.keys(previous), ...Object.keys(digests)])) {
    if (previous[key] !== digests[key]) {
      console.log(key);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
