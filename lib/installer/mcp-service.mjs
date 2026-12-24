import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mcpPaths, PORT_CANDIDATES } from '../mcp/config.mjs';
import {
  createJobName, JOB_NAME_CONFLICT_EXIT, jobOpen, jobProcessIds, jobTerminate, loadNative,
  resolveNativeExecutable,
} from '../safe-fs/native.mjs';
import { ensurePrivateDirectory, writePrivateFileAtomic } from '../safe-fs/private-dir.mjs';

const launchLabel = 'dev.arc.mcp';
const systemdUnit = 'arc-mcp.service';
const unloadTimeoutMs = 5000;
const unloadPollIntervalMs = 200;
// Windows may silently skip a longer Run command at login.
const runCommandLimit = 259;
const launcherArgsLimit = 65532;
const runKeyPath = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const launcherPattern = /^arc-launcher-[0-9a-f]{12}\.exe$/;
const jobNamePattern = /^Local\\arc-job-mcp-[0-9a-f]{16}$/;
const windowsNative = {
  jobOpen, jobProcessIds, jobTerminate, resolveNativeExecutable,
  jobClose: job => loadNative().jobClose(job),
};

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function renderLaunchAgent({ nodePath, entry, logFile }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${launchLabel}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodePath)}</string>
    <string>${escapeXml(entry)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escapeXml(logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logFile)}</string>
</dict>
</plist>
`;
}

function systemdWord(value) {
  const escaped = value.replaceAll('%', '%%');
  return /[\s"'\\]/u.test(escaped) ? JSON.stringify(escaped) : escaped;
}

export function renderSystemdUnit({ nodePath, entry }) {
  return `[Unit]
Description=ARC MCP server

[Service]
ExecStart=${systemdWord(nodePath)} ${systemdWord(entry.replaceAll('$', () => '$$'))}
Restart=on-failure
RestartSec=2

[Install]
WantedBy=default.target
`;
}

export function renderRunCommand({ launcher }) {
  return `"${launcher}"`;
}

// The launcher started without arguments reads these from launcher.args beside itself.
export function renderLauncherArgs({ jobName, nodePath, supervisor, serviceFile }) {
  return `--job ${jobName} --no-window -- "${nodePath}" "${supervisor}" "${serviceFile}"`;
}

export function serviceLayout({ platform, userHome, env = {} }) {
  if (platform === 'win32') {
    const unitPath = path.join(userHome, '.arc', 'mcp', 'service', 'service.json');
    return { kind: 'windows-run', unitPath, runKey: runKeyPath, runValue: 'ARC MCP' };
  }
  if (platform === 'darwin') {
    return { kind: 'launchd', unitPath: path.join(userHome, 'Library', 'LaunchAgents', `${launchLabel}.plist`) };
  }
  return {
    kind: 'systemd',
    unitPath: path.join(env.XDG_CONFIG_HOME || path.join(userHome, '.config'), 'systemd', 'user', systemdUnit),
  };
}

export function createServiceManager({
  platform = process.platform, uid, userHome, env, run,
  clock = () => performance.now(), sleep = delay,
  native = windowsNative, spawnDetached = spawn, runKey,
}) {
  if (platform === 'win32') {
    return createWindowsServiceManager({ userHome, env, run, clock, sleep, native, spawnDetached, runKey });
  }
  const { kind, unitPath } = serviceLayout({ platform, userHome, env });
  const launchd = kind === 'launchd';
  const domain = `gui/${uid}`;
  const service = `${domain}/${launchLabel}`;
  const printArgs = ['print', service];

  function failure(reason, command = [], exitCode = null) {
    return { ok: false, reason, command, exitCode, path: unitPath };
  }

  async function execute(file, args, { reason = 'command_failed', handleFailure, timeout } = {}) {
    const command = [file, ...args];
    try {
      const result = await run(file, args, timeout === undefined ? { env } : { env, timeout });
      if (result.code === 0) return { ok: true };
      return handleFailure?.(result) ?? failure(reason, command, result.code);
    } catch {
      return failure(reason, command);
    }
  }

  const launchctl = (...args) => execute('launchctl', args);
  const bootstrap = () => launchctl('bootstrap', domain, unitPath);
  const bootout = () => execute('launchctl', ['bootout', service], {
    handleFailure: ({ stderr }) => {
      if (/\b(?:no such process|could not find service|not loaded)\b/i.test(stderr ?? '')) return { ok: true };
    },
  });
  const print = timeout => execute('launchctl', printArgs, {
    timeout,
    handleFailure: ({ stdout, stderr }) => {
      if (/^[ \t]*Could not find service\b/im.test(`${stderr ?? ''}\n${stdout ?? ''}`)) {
        return { ok: false, notLoaded: true };
      }
    },
  });

  async function waitForUnload() {
    const deadline = clock() + unloadTimeoutMs;
    for (let remaining = unloadTimeoutMs; remaining > 0; remaining = deadline - clock()) {
      const status = await print(Math.ceil(remaining));
      if (status.notLoaded) return { ok: true };
      if (!status.ok) return status;
      const wait = Math.min(unloadPollIntervalMs, deadline - clock());
      if (wait > 0) await sleep(wait);
    }
    return failure('unload_timeout', ['launchctl', ...printArgs], 0);
  }

  async function systemctl(...commands) {
    let result = await execute('systemctl', ['--user', 'show-environment'], { reason: 'service_manager_unavailable' });
    for (const args of commands) {
      if (!result.ok) break;
      result = await execute('systemctl', ['--user', ...args]);
    }
    return result;
  }

  return {
    write({ nodePath, entry, logFile }) {
      const defaults = mcpPaths(userHome);
      const input = { nodePath, entry: entry ?? defaults.entry, logFile: logFile ?? defaults.logFile };
      try {
        mkdirSync(path.dirname(unitPath), { recursive: true });
        if (launchd) mkdirSync(path.dirname(input.logFile), { recursive: true, mode: 0o700 });
        writeFileSync(unitPath, launchd ? renderLaunchAgent(input) : renderSystemdUnit(input));
        return { ok: true };
      } catch {
        return failure('unit_write_failed');
      }
    },
    async start() {
      if (!launchd) return systemctl(['daemon-reload'], ['enable', '--now', systemdUnit]);
      const enabled = await launchctl('enable', service);
      if (!enabled.ok) return enabled;
      const status = await print();
      if (status.notLoaded) return bootstrap();
      return status.ok ? launchctl('kickstart', '-k', service) : status;
    },
    async restart() {
      if (!launchd) return systemctl(['daemon-reload'], ['restart', systemdUnit]);
      const enabled = await launchctl('enable', service);
      if (!enabled.ok) return enabled;
      const status = await print();
      if (status.notLoaded) return bootstrap();
      if (!status.ok) return status;
      const bootedOut = await bootout();
      if (!bootedOut.ok) return bootedOut;
      const unloaded = await waitForUnload();
      return unloaded.ok ? bootstrap() : unloaded;
    },
    async stop() {
      if (!launchd) return systemctl(['disable', '--now', systemdUnit]);
      const unloaded = await bootout();
      return unloaded.ok ? launchctl('disable', service) : unloaded;
    },
    remove() {
      try {
        rmSync(unitPath, { force: true });
        return { ok: true };
      } catch {
        return failure('unit_remove_failed');
      }
    },
  };
}

function createWindowsServiceManager({ userHome, env, run, clock, sleep, native, spawnDetached, runKey }) {
  const layout = serviceLayout({ platform: 'win32', userHome });
  const { unitPath, runValue } = layout;
  const key = runKey ?? layout.runKey;
  const serviceDir = path.dirname(unitPath);
  const argsFile = path.join(serviceDir, 'launcher.args');
  const ok = { ok: true };

  function failure(reason, command = [], exitCode = null) {
    return { ok: false, reason, command, exitCode, path: unitPath };
  }

  function readService() {
    try {
      const service = JSON.parse(readFileSync(unitPath, 'utf8'));
      const files = ['launcher', 'nodePath', 'supervisor'];
      return jobNamePattern.test(service.jobName) && files.every(name => path.isAbsolute(service[name])) ? service : null;
    } catch {
      return null;
    }
  }

  // The Job name in launcher.args, or null unless the whole file is exactly what write() records.
  function launcherArgsJobName() {
    try {
      const stat = lstatSync(argsFile);
      if (!stat.isFile() || stat.size === 0 || stat.size % 2 || stat.size > launcherArgsLimit) return null;
      const [, jobName, nodePath, supervisor, serviceFile] =
        /^--job (\S+) --no-window -- "([^"\0\r\n]+)" "([^"\0\r\n]+)" "([^"\0\r\n]+)"$/
          .exec(readFileSync(argsFile, 'utf16le')) ?? [];
      return jobNamePattern.test(jobName) && path.isAbsolute(nodePath) && path.isAbsolute(supervisor) &&
        serviceFile === unitPath ? jobName : null;
    } catch {
      return null;
    }
  }

  async function registry(reason, args) {
    const root = Object.entries(env).find(([name]) => name.toLowerCase() === 'systemroot')?.[1];
    // A drive is required: path.win32.isAbsolute also accepts \Windows.
    if (!/^[a-z]:[\\/]/i.test(root ?? '')) return failure(reason);
    const file = path.win32.join(root, 'System32', 'reg.exe');
    const command = [file, ...args];
    try {
      const { code } = await run(file, args, { env });
      return { ok: true, code, command };
    } catch {
      return failure(reason, command);
    }
  }

  // Runs one step on the open Job and always closes the handle: an open handle keeps the Job name alive.
  function withJob(jobName, step) {
    let job;
    try {
      job = native.jobOpen(jobName);
    } catch (error) {
      if (error.code === 'ENOENT') return 'absent';
      throw error;
    }
    try {
      return step(job);
    } finally {
      native.jobClose(job);
    }
  }

  const jobState = jobName => withJob(jobName, job => native.jobProcessIds(job).length ? 'running' : 'empty');
  const terminate = jobName => withJob(jobName, job => native.jobTerminate(job));

  // Job errors become a failure instead of escaping the step.
  async function guarded(step) {
    try {
      return await step();
    } catch (error) {
      return failure(error.code === 'EACCES' ? 'access_denied' : 'command_failed');
    }
  }

  // Waits for the Job name to disappear; false after the time limit.
  async function released(jobName) {
    const deadline = clock() + unloadTimeoutMs;
    while (jobState(jobName) !== 'absent') {
      if (clock() >= deadline) return false;
      await sleep(unloadPollIntervalMs);
    }
    return true;
  }

  async function launch({ launcher, jobName }) {
    if (!await released(jobName)) return failure('unload_timeout');
    // The same command as the Run value, so a start takes the login path.
    const command = [launcher];
    let ended;
    try {
      // The user home, because a working folder inside the server copy would block its replacement.
      const child = spawnDetached(launcher, [], { cwd: userHome, env, detached: true, stdio: 'ignore', windowsHide: true });
      child.once('error', () => { ended = { code: null }; });
      child.once('exit', code => { ended = { code }; });
      child.unref();
    } catch {
      return failure('command_failed', command);
    }
    const deadline = clock() + unloadTimeoutMs;
    while (jobState(jobName) !== 'running') {
      if (ended) {
        const reason = ended.code === JOB_NAME_CONFLICT_EXIT ? 'job_name_conflict' : 'command_failed';
        return failure(reason, command, ended.code);
      }
      if (clock() >= deadline) return failure('command_failed', command);
      await sleep(unloadPollIntervalMs);
    }
    return ok;
  }

  function launcherFiles() {
    try {
      return readdirSync(serviceDir).filter(name => launcherPattern.test(name)).map(name => path.join(serviceDir, name));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  // Returns the files still there after the time limit. A launcher that just exited can stay locked briefly.
  async function deleteFiles(files) {
    const deadline = clock() + unloadTimeoutMs;
    let pending = files;
    for (;;) {
      pending = pending.filter(file => {
        try {
          rmSync(file, { force: true });
          return false;
        } catch {
          return true;
        }
      });
      if (!pending.length || clock() >= deadline) return pending;
      await sleep(unloadPollIntervalMs);
    }
  }

  return {
    async write({ nodePath, entry, logFile }) {
      const defaults = mcpPaths(userHome);
      const input = { nodePath, entry: entry ?? defaults.entry, logFile: logFile ?? defaults.logFile };
      try {
        for (const directory of [path.dirname(defaults.root), defaults.root, serviceDir, path.dirname(input.logFile)]) {
          if (process.platform === 'win32') ensurePrivateDirectory(directory);
          else mkdirSync(directory, { recursive: true, mode: 0o700 });
        }
      } catch {
        return failure('unit_write_failed');
      }
      let jobName = readService()?.jobName ?? launcherArgsJobName();
      if (!jobName) {
        // Without the Job name, a launcher that cannot be deleted may be a running server that a new name would lose.
        try {
          if ((await deleteFiles(launcherFiles())).length) return failure('command_failed');
        } catch {
          return failure('command_failed');
        }
        jobName = createJobName();
      }
      let launcher;
      try {
        const bytes = readFileSync(native.resolveNativeExecutable('arc-launcher'));
        const digest = createHash('sha256').update(bytes).digest('hex');
        launcher = path.join(serviceDir, `arc-launcher-${digest.slice(0, 12)}.exe`);
        const existing = lstatSync(launcher, { throwIfNoEntry: false });
        // A launcher in use is never overwritten: the same name must already hold the same bytes.
        if (!existing) writePrivateFileAtomic(serviceDir, path.basename(launcher), bytes);
        else if (!existing.isFile() || createHash('sha256').update(readFileSync(launcher)).digest('hex') !== digest) {
          return failure('launcher_unavailable');
        }
      } catch {
        return failure('launcher_unavailable');
      }
      const service = {
        launcher, nodePath, supervisor: path.join(path.dirname(input.entry), 'supervisor.mjs'),
        entry: input.entry, logFile: input.logFile, jobName,
      };
      try {
        writePrivateFileAtomic(serviceDir, path.basename(unitPath), Buffer.from(JSON.stringify(service, null, 2) + '\n'));
        const args = renderLauncherArgs({ ...service, serviceFile: unitPath });
        writePrivateFileAtomic(serviceDir, path.basename(argsFile), Buffer.from(args, 'utf16le'));
      } catch {
        return failure('unit_write_failed');
      }
      const value = renderRunCommand(service);
      if (value.length > runCommandLimit) return failure('registry_write_failed');
      const added = await registry('registry_write_failed', ['add', key, '/v', runValue, '/t', 'REG_SZ',
        '/d', value, '/f']);
      if (!added.ok) return added;
      return added.code === 0 ? ok : failure('registry_write_failed', added.command, added.code);
    },
    start: () => guarded(async () => {
      const service = readService();
      if (!service) return failure('command_failed');
      return jobState(service.jobName) === 'running' ? ok : launch(service);
    }),
    restart: () => guarded(async () => {
      const service = readService();
      if (!service) return failure('command_failed');
      terminate(service.jobName);
      const started = await launch(service);
      if (!started.ok) return started;
      const current = path.basename(service.launcher);
      const warnings = await deleteFiles(launcherFiles().filter(file => path.basename(file) !== current));
      return warnings.length ? { ok: true, warnings } : ok;
    }),
    stop: () => guarded(async () => {
      const recorded = readService()?.jobName;
      const jobName = recorded ?? launcherArgsJobName();
      let ended = true;
      let denied = false;
      if (jobName) {
        // The Run value is deleted even when the Job is out of reach or its name outlasts the time limit.
        try {
          terminate(jobName);
          ended = await released(jobName);
        } catch (error) {
          // A server started from an administrator terminal refuses a normal one.
          if (error.code !== 'EACCES') throw error;
          denied = true;
        }
      }
      const found = await registry('registry_remove_failed', ['query', key, '/v', runValue]);
      if (!found.ok) return found;
      if (found.code === 0) {
        const deleted = await registry('registry_remove_failed', ['delete', key, '/v', runValue, '/f']);
        if (!deleted.ok) return deleted;
        if (deleted.code !== 0) return failure('registry_remove_failed', deleted.command, deleted.code);
      }
      if (denied) return failure('access_denied');
      if (!ended) return failure('unload_timeout');
      // Without service.json, only launchers that can be deleted show that no server is left.
      if (!recorded && (await deleteFiles(launcherFiles())).length) return failure('command_failed');
      return ok;
    }),
    async remove() {
      try {
        // service.json goes last, so a failed removal can be retried.
        if ((await deleteFiles([...launcherFiles(), argsFile])).length || (await deleteFiles([unitPath])).length) {
          return failure('unit_remove_failed');
        }
        return ok;
      } catch {
        return failure('unit_remove_failed');
      }
    },
  };
}

export async function choosePort({ recorded, isListenable, isOwnServer = () => false }) {
  if (PORT_CANDIDATES.includes(recorded)) {
    if (await isListenable(recorded) || await isOwnServer(recorded)) return recorded;
  }
  for (const port of PORT_CANDIDATES) {
    if (port !== recorded && await isListenable(port)) return port;
  }
  return null;
}

export async function waitForHealth({ port, token, timeoutMs = 5000, intervalMs = 200, fetchImpl = fetch }) {
  const controller = new AbortController();
  const { signal } = controller;
  const url = `http://127.0.0.1:${port}/arc/status`;
  let timeout;
  let retry;
  const deadline = new Promise(resolve => {
    timeout = setTimeout(() => {
      resolve(false);
      controller.abort();
    }, timeoutMs);
  });

  async function poll() {
    while (!signal.aborted) {
      try {
        const response = await fetchImpl(url, {
          headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal,
        });
        if (response.status === 200) return true;
      } catch {
        // The service may still be starting.
      }
      if (!signal.aborted) await new Promise(resolve => { retry = setTimeout(resolve, intervalMs); });
    }
    return false;
  }

  try {
    return await Promise.race([deadline, poll()]);
  } finally {
    clearTimeout(timeout);
    clearTimeout(retry);
  }
}
