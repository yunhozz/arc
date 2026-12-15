export type ErrorKind = 'server_error' | 'runtime_error' | 'client_disconnected';

interface Call {
  at: number;
  tool: string;
  platform: string;
  kind: ErrorKind | null;
}

interface RecentError {
  at: string;
  tool: string;
  platform: string;
  kind: ErrorKind;
}

export function createActivity({now = Date.now, windowMs = 300000, ringMax = 10000, errorsMax = 20} = {}) {
  const ring = new Array<Call>(ringMax);
  const active = new Map<symbol, Call>();
  const callsByTool = new Map<string, number>();
  const byPlatform = new Map<string, {calls: number; lastCallAt: string}>();
  const recentErrors: RecentError[] = [];
  let cursor = 0;
  let size = 0;

  function begin(tool: string, platform: string) {
    const at = now();
    const token = Symbol();
    const call = {at, tool, platform, kind: null};
    active.set(token, call);
    if (ringMax > 0) {
      ring[cursor] = call;
      cursor = (cursor + 1) % ringMax;
      size = Math.min(size + 1, ringMax);
    }
    callsByTool.set(tool, (callsByTool.get(tool) ?? 0) + 1);
    byPlatform.set(platform, {
      calls: (byPlatform.get(platform)?.calls ?? 0) + 1,
      lastCallAt: new Date(at).toISOString(),
    });
    return token;
  }

  function end(token: symbol, {kind}: {kind: ErrorKind | null}) {
    const call = active.get(token);
    if (!call) return;
    active.delete(token);
    call.kind = kind;
    if (kind) {
      recentErrors.unshift({at: new Date(now()).toISOString(), tool: call.tool, platform: call.platform, kind});
      if (recentErrors.length > errorsMax) recentErrors.pop();
    }
  }

  function snapshot() {
    const cutoff = now() - windowMs;
    let callsInWindow = 0;
    let errorsInWindow = 0;
    for (let index = 0; index < size; index++) {
      const call = ring[index];
      if (call.at < cutoff) continue;
      callsInWindow++;
      if (call.kind) errorsInWindow++;
    }
    return {
      inFlight: active.size,
      windowMs,
      callsInWindow,
      errorsInWindow,
      callsByTool: Object.fromEntries(callsByTool),
      byPlatform: Object.fromEntries([...byPlatform].map(([platform, stats]) => [platform, {...stats}])),
      recentErrors: recentErrors.map(error => ({...error})),
    };
  }

  return {begin, end, snapshot};
}
