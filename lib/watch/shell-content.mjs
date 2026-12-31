import path from 'node:path';
import fsp from 'node:fs/promises';
import {constants} from 'node:fs';
import {isUtf8} from 'node:buffer';
import {openNoFollow} from '../runtime/host-native.mjs';
import {WATCH_LIMITS as L} from './model.mjs';
import {contentCounts, fileCounts} from './line-counts.mjs';

// ctime also reveals writes that restore the size and mtime.
const stampOf = stat => [stat.mtimeMs,stat.ctimeMs,stat.size,stat.ino,stat.mode].join(':');
// With openNoFollow: never follow a link, or wait for a pipe, that replaced the file after lstat.
const READ_FLAGS = constants.O_RDONLY | constants.O_NONBLOCK;

/** The text of exactly the state described by stamp, or null. */
async function readText(file, size, stamp) {
  const handle = await openNoFollow(file,READ_FLAGS);
  try {
    const data = Buffer.alloc(size);
    for (let offset=0; offset<size;) {
      const {bytesRead} = await handle.read(data,offset,size-offset,offset);
      if (!bytesRead) return null;
      offset += bytesRead;
    }
    // Compared with the lstat before the open, so it covers the whole read.
    return stampOf(await handle.stat()) === stamp && !data.includes(0) && isUtf8(data) ? data : null;
  } finally { await handle.close(); }
}

/**
 * Keeps the text of shell-detected files in memory only, to count changed lines.
 * Each root owns a Map of file to {stamp,data}; data is null when unknown.
 * The byte limit covers every root.
 */
export function createShellContent() {
  let kept = 0, closed = false;
  function drop(contents, file) {
    kept -= contents.get(file)?.data?.length ?? 0;
    contents.delete(file);
  }
  const release = contents => { for (const file of contents.keys()) drop(contents,file); };
  return {
    release,
    /** Renew every changed file, and count the lines of those in kinds. */
    async refresh(top, contents, stats, kinds) {
      const counts = new Map(), links = new Map();
      let budget = L.shellCompareMs;
      function compare(kind, before, after) {
        if (budget <= 0 || !after || (kind === 'file_change' && !before)) return undefined;
        const start = performance.now(), expired = () => performance.now()-start >= budget;
        const found = kind === 'file_create' ? contentCounts(after.toString())
          : fileCounts(before.toString(),after.toString(),expired);
        budget -= performance.now()-start;
        return found;
      }
      const underLink = dir => {
        if (dir === top) return false;
        if (!links.has(dir)) links.set(dir,(async()=>
          await underLink(path.dirname(dir)) || (await fsp.lstat(dir)).isSymbolicLink())());
        return links.get(dir);
      };
      const fits = (file, size) => kept - (contents.get(file)?.data?.length ?? 0) + size <= L.shellKeptBytesMax;
      const changed = [...stats].filter(([file,stat]) => contents.get(file)?.stamp !== stampOf(stat)).values();
      await Promise.all(Array.from({length:L.shellReadsAtOnce},async()=>{
        for (const [file,stat] of changed) {
          if (closed) return;
          const stamp = stampOf(stat);
          let data = null;
          try {
            if (stat.isFile() && stat.size <= L.shellFileBytesMax && fits(file,stat.size)
              && !await underLink(path.dirname(file))) data = await readText(file,stat.size,stamp);
          } catch { /* an unreadable file only loses its numbers */ }
          if (closed) return;
          if (data && !fits(file,data.length)) data = null;
          const found = kinds.has(file) && compare(kinds.get(file),contents.get(file)?.data,data);
          if (found) counts.set(file,found);
          drop(contents,file);
          contents.set(file,{stamp,data});
          kept += data?.length ?? 0;
        }
      }));
      return counts;
    },
    drop,
    close() { closed = true; },
  };
}
