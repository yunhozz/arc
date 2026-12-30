import {WATCH_LIMITS} from './model.mjs';

const string = value => typeof value === 'string';

function splitLines(text) {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

function tally(lines) {
  const counts = {added:0, removed:0};
  for (const line of lines) {
    if (!string(line)) return undefined;
    if (line[0] === '+') counts.added++;
    else if (line[0] === '-') counts.removed++;
  }
  return known(counts);
}

// A change without any counted line says nothing, so it is unknown as well.
const known = counts => counts.added || counts.removed ? counts : undefined;

/** Every counter returns undefined, never zeros, when the log does not say. */
export function contentCounts(content) {
  return string(content) ? known({added:splitLines(content).length, removed:0}) : undefined;
}

export function patchCounts(hunks) {
  if (!Array.isArray(hunks) || !hunks.every(hunk => Array.isArray(hunk?.lines))) return undefined;
  return tally(hunks.flatMap(hunk => hunk.lines));
}

export function diffCounts(diff) {
  if (!string(diff)) return undefined;
  const lines = diff.split('\n'), start = lines.findIndex(line => line.startsWith('@@'));
  return start < 0 ? undefined : tally(lines.slice(start));
}

// Shortest line edit (Myers), given up beyond a fixed number of changed lines.
export function replacementCounts(before, after) {
  if (!string(before) || !string(after)) return undefined;
  // Text replaced up to a different line ending may keep part of a line.
  if (before && before.endsWith('\n') !== (after === '' || after.endsWith('\n'))) return undefined;
  const a = splitLines(before), b = splitLines(after);
  const reach = new Map([[1,0]]);
  for (let d=0;d<=Math.min(a.length+b.length,WATCH_LIMITS.diffLinesMax);d++) {
    for (let k=-d;k<=d;k+=2) {
      const down = k === -d || (k !== d && reach.get(k-1) < reach.get(k+1));
      let x = down ? reach.get(k+1) : reach.get(k-1)+1;
      while (x < a.length && x-k < b.length && a[x] === b[x-k]) x++;
      reach.set(k,x);
      if (x >= a.length && x-k >= b.length) {
        const added = (d + b.length - a.length) / 2;
        return known({added, removed:d-added});
      }
    }
  }
  return undefined;
}
