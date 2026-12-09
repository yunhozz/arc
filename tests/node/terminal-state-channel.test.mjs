import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const source = new URL('../../lib/terminal/state-channel.mjs', import.meta.url);
const api = await import(source).catch(error => {
  if (error.code === 'ERR_MODULE_NOT_FOUND' && error.url === source.href) return {};
  throw error;
});

function openChannel(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-terminal-state-'));
  const file = path.join(dir, 'state');
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const fd = fs.openSync(file, 'w');
  return {fd, read:() => fs.readFileSync(file)};
}

test('writes one byte per terminal state in order to the supplied descriptor', t => {
  assert.equal(typeof api.reportTerminalState, 'function');
  const {fd,read} = openChannel(t);
  const env = {ARC_WATCH_STATE_FD:String(fd)};
  try {
    for (const kind of ['A','M','R']) api.reportTerminalState(kind, {env});
    assert.deepEqual(read(), Buffer.from('AMR'));
  } finally {
    fs.closeSync(fd);
  }
});

test('ignores an absent descriptor, invalid descriptors and an unknown state', t => {
  assert.equal(typeof api.reportTerminalState, 'function');
  const {fd,read} = openChannel(t);
  try {
    api.reportTerminalState('A', {env:{}});
    for (const value of ['', '2', '-3', fd+'.5', fd+'extra']) {
      api.reportTerminalState('A', {env:{ARC_WATCH_STATE_FD:value}});
    }
    api.reportTerminalState('X', {env:{ARC_WATCH_STATE_FD:String(fd)}});
    assert.deepEqual(read(), Buffer.alloc(0));
  } finally {
    fs.closeSync(fd);
  }
  assert.doesNotThrow(() => api.reportTerminalState('R', {env:{ARC_WATCH_STATE_FD:String(fd)}}));
});
