import {readMcpConfig, readToken} from './config.mjs';

type UnavailableReason = 'connection_refused' | 'timeout' | 'unauthorized';

export async function readMcpState({userHome, timeoutMs = 800, fetchImpl = fetch, now = Date.now}: {
  userHome: string; timeoutMs?: number; fetchImpl?: typeof fetch; now?: () => number;
}) {
  const {config} = readMcpConfig(userHome);
  const token = readToken(userHome);
  if (!config || !token) return {setup: 'missing'} as const;
  if (!config.enabled) return {setup: 'ok', config, enabled: false} as const;

  const {port} = config;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    return {setup: 'missing'} as const;
  }

  const online = {setup: 'ok', config, enabled: true} as const;
  const unavailable = (reason: UnavailableReason) => ({...online, health: 'not_responding', reason} as const);
  const controller = new AbortController();
  const startedAt = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<ReturnType<typeof unavailable>>(resolve => {
    timer = setTimeout(() => {
      resolve(unavailable('timeout'));
      controller.abort();
    }, timeoutMs);
  });

  async function requestStatus() {
    try {
      const response = await fetchImpl('http://127.0.0.1:' + port + '/arc/status', {
        headers: {Authorization: 'Bearer ' + token},
        redirect: 'error',
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) return unavailable('unauthorized');
      if (!response.ok) return unavailable('connection_refused');
      const status: unknown = await response.json();
      return {...online, health: 'ok', latencyMs: Math.max(0, now() - startedAt), status} as const;
    } catch {
      return unavailable(controller.signal.aborted ? 'timeout' : 'connection_refused');
    }
  }

  try {
    return await Promise.race([requestStatus(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
