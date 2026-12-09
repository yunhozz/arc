import fs from 'node:fs';

export function reportTerminalState(kind, {env} = {}) {
  if (kind !== 'A' && kind !== 'M' && kind !== 'R') return;
  try {
    const fd = Number(env?.ARC_WATCH_STATE_FD);
    if (Number.isInteger(fd) && fd >= 3) fs.writeSync(fd, kind);
  } catch {}
}
