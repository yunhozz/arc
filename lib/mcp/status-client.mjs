import { readMcpConfig, readToken } from './config.mjs';
export async function readMcpState({ userHome, timeoutMs = 800, fetchImpl = fetch, now = Date.now }) {
    const { config } = readMcpConfig(userHome);
    const token = readToken(userHome);
    if (!config || !token)
        return { setup: 'missing' };
    if (!config.enabled)
        return { setup: 'ok', config, enabled: false };
    const { port } = config;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        return { setup: 'missing' };
    }
    const online = { setup: 'ok', config, enabled: true };
    const unavailable = (reason) => ({ ...online, health: 'not_responding', reason });
    const controller = new AbortController();
    const startedAt = now();
    let timer;
    const deadline = new Promise(resolve => {
        timer = setTimeout(() => {
            resolve(unavailable('timeout'));
            controller.abort();
        }, timeoutMs);
    });
    async function requestStatus() {
        try {
            const response = await fetchImpl('http://127.0.0.1:' + port + '/arc/status', {
                headers: { Authorization: 'Bearer ' + token },
                redirect: 'error',
                signal: controller.signal,
            });
            if (response.status === 401 || response.status === 403)
                return unavailable('unauthorized');
            if (!response.ok)
                return unavailable('connection_refused');
            const status = await response.json();
            return { ...online, health: 'ok', latencyMs: Math.max(0, now() - startedAt), status };
        }
        catch {
            return unavailable(controller.signal.aborted ? 'timeout' : 'connection_refused');
        }
    }
    try {
        return await Promise.race([requestStatus(), deadline]);
    }
    finally {
        clearTimeout(timer);
    }
}
