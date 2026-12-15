import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { mcpPaths, PORT_CANDIDATES } from '../mcp/config.mjs';

const launchLabel = 'dev.arc.mcp';
const systemdUnit = 'arc-mcp.service';
const unloadTimeoutMs = 5000;
const unloadPollIntervalMs = 200;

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

export function serviceLayout({ platform, userHome, env = {} }) {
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
}) {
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
