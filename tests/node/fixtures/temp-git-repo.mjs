import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {removeTree} from './remove-tree.mjs';

export function isolatedGitEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
  return Object.assign(env, {GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null'});
}

export async function createTempGitRepo(t, {files = {}} = {}) {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'arc-test-repo-'));
  t.after(() => removeTree(cwd));

  for (const [name, content] of Object.entries(files)) {
    const filename = path.join(cwd, name);
    await fs.mkdir(path.dirname(filename), {recursive: true});
    await fs.writeFile(filename, content);
  }

  const env = isolatedGitEnv();
  const config = [
    '-c', 'user.name=arc-test',
    '-c', 'user.email=arc-test@example.invalid',
    '-c', 'commit.gpgsign=false',
    '-c', 'init.defaultBranch=main',
  ];
  for (const args of [['init', '-q'], ['add', '-A'], ['commit', '-q', '--allow-empty', '-m', 'fixture']]) {
    execFileSync('git', [...config, ...args], {cwd, env});
  }

  return fs.realpath(cwd);
}
