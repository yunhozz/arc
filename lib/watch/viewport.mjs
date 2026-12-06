import {parseMouse} from '../terminal/mouse.mjs';
import {displayWidth, graphemeWidth} from './text-width.mjs';

export const VIEWPORT_LIMIT = 5000;

const PILL_TEXT = '[ ↓ Jump to bottom (click) ]';
const PILL_WIDTH = displayWidth(PILL_TEXT);
const graphemes = new Intl.Segmenter(undefined, {granularity:'grapheme'});
const sgr = /(\x1b\[[0-9;:]*m)/;
const printableAscii = /^[\x20-\x7e]*$/;

function isOnPill(pill, row, col) {
  return pill !== null && row === pill.row && col >= pill.from && col < pill.to;
}

function lineWidth(line) {
  let width = 0;
  for (const part of line.split(sgr)) {
    // Match the clipper's treatment of fragments that start with CSI.
    if (part.startsWith('\x1b[')) continue;
    width += printableAscii.test(part) ? part.length : displayWidth(part);
  }
  return width;
}

function clipFrameLine(line, maxWidth, width = lineWidth(line)) {
  if (width <= maxWidth) return line;
  let result = '', used = 0;
  for (const part of line.split(sgr)) {
    if (part.startsWith('\x1b[')) {
      result += part;
      continue;
    }
    for (const {segment} of graphemes.segment(part)) {
      const size = graphemeWidth(segment);
      if (used + size > maxWidth) return result + '\x1b[0m';
      result += segment;
      used += size;
    }
  }
  return result;
}

export function createWatchViewport({renderItem, limit = VIEWPORT_LIMIT}) {
  let entries = [];
  let eventCount = 0;
  let lineCount = 0;
  let width = 80;
  let bodyRows = 0;
  let offset = 0;
  let lastPill = null;
  let lastColor = false;
  let pointer = null;

  const maxOffset = () => Math.max(0, lineCount - bodyRows);
  const clamp = value => Math.max(0, Math.min(value, maxOffset()));

  function push(items) {
    const scrolled = offset > 0;
    const top = maxOffset() - offset;
    for (const item of items) {
      const lines = renderItem(item, width);
      entries.push({item, lines, widths:[]});
      lineCount += lines.length;
      if (item.kind === 'event') eventCount++;
    }

    let droppedBeforeTop = 0;
    if (eventCount > limit) {
      let start = 0;
      entries = entries.filter(({item, lines}) => {
        const drop = eventCount > limit && item.kind === 'event';
        if (drop) {
          eventCount--;
          lineCount -= lines.length;
          droppedBeforeTop += Math.min(lines.length, Math.max(0, top - start));
        }
        start += lines.length;
        return !drop;
      });
    }

    // Brief items can survive eviction and sit before the first retained event.
    if (scrolled) offset = clamp(maxOffset() - (top - droppedBeforeTop));
  }

  function layout({width:nextWidth, bodyRows:nextBodyRows}) {
    if (width === nextWidth && bodyRows === nextBodyRows) return;

    const scrolled = offset > 0;
    const top = maxOffset() - offset;
    bodyRows = nextBodyRows;
    if (width === nextWidth) {
      if (scrolled) offset = clamp(maxOffset() - top);
      return;
    }
    let oldEnd = 0;
    let newTop = 0;
    lineCount = 0;
    for (const entry of entries) {
      oldEnd += entry.lines.length;
      entry.lines = renderItem(entry.item, nextWidth);
      entry.widths = [];
      if (oldEnd <= top) newTop += entry.lines.length;
      lineCount += entry.lines.length;
    }
    width = nextWidth;
    offset = scrolled ? clamp(maxOffset() - newTop) : 0;
  }

  function scroll(delta) {
    offset = clamp(offset - delta);
  }

  function clear() {
    entries = [];
    eventCount = 0;
    lineCount = 0;
    offset = 0;
  }

  function frame(statusLines, {columns, rows, color}) {
    const maxWidth = Math.max(0, columns - 1);
    const status = statusLines.slice(0, rows);
    const visibleRows = rows - status.length;
    let start = Math.max(0, lineCount - visibleRows - offset);
    const lines = [];
    for (const entry of entries) {
      const remaining = visibleRows - lines.length;
      if (remaining === 0) break;
      if (start >= entry.lines.length) {
        start -= entry.lines.length;
        continue;
      }
      const end = Math.min(start + remaining, entry.lines.length);
      for (let index = start; index < end; index++) {
        const line = entry.lines[index];
        const width = entry.widths[index] ??= lineWidth(line);
        lines.push(clipFrameLine(line, maxWidth, width));
      }
      start = 0;
    }
    while (lines.length < visibleRows) lines.push('');

    let pill = null;
    if (offset > 0 && visibleRows > 0) {
      const row = visibleRows - 1;
      const from = Math.max(0, Math.floor((columns - PILL_WIDTH) / 2));
      const to = Math.min(from + PILL_WIDTH, maxWidth);
      if (to > from) pill = {row, from, to};
      if (color && pointer && isOnPill(pill, pointer.row, pointer.col)) pill.hover = true;
      const text = color ? `\x1b[${pill?.hover ? 100 : 7}m${PILL_TEXT}\x1b[0m` : PILL_TEXT;
      lines[row] = clipFrameLine(' '.repeat(from) + text, maxWidth);
    }
    lastPill = pill;
    lastColor = Boolean(color);
    for (const line of status) lines.push(clipFrameLine(line, maxWidth));
    return {lines, pill};
  }

  function hitPill(row, col) {
    return isOnPill(lastPill, row, col);
  }

  function point(row, col) {
    pointer = {row, col};
    return lastPill !== null && lastColor && hitPill(row, col) !== Boolean(lastPill.hover);
  }

  function unpoint() {
    pointer = null;
    return Boolean(lastPill?.hover);
  }

  return {
    push, layout, scroll, clear, frame, hitPill, point, unpoint,
    page:direction => scroll(direction * bodyRows),
    home:() => { offset = maxOffset(); },
    end:() => { offset = 0; },
    history:() => entries.flatMap(({lines}) => lines),
    atBottom:() => offset === 0,
  };
}

const KEYS = {
  '\x1b[A':'up', '\x1bOA':'up',
  '\x1b[B':'down', '\x1bOB':'down',
  '\x1b[5~':'pageup', '\x1b[6~':'pagedown',
  '\x1b[H':'home', '\x1bOH':'home', '\x1b[1~':'home', '\x1b[7~':'home',
  '\x1b[F':'end', '\x1bOF':'end', '\x1b[4~':'end', '\x1b[8~':'end',
};

export function decodeWatchInput(text) {
  const events = [];
  let index = 0;
  while (index < text.length) {
    const key = text[index];
    if (key !== '\x1b') {
      if (key === '\x03') events.push({name:'interrupt'});
      if (key === '\x0c') events.push({name:'clear'});
      index++;
      continue;
    }

    const input = text.slice(index);
    if (input.length === 1) break;
    const mouse = parseMouse(input);
    if (mouse) {
      const bytes = mouse === 'pending' ? input : input.slice(0, mouse.length);
      // An incomplete X10 packet must leave subsequent control keys available.
      if (!/[\x00-\x1f]/.test(bytes.slice(1))) {
        if (mouse === 'pending') break;
        if (mouse.event) events.push(mouse.event);
        index += mouse.length;
        continue;
      }
    }

    const escape = /^\x1b(?:\[|O)[0-?]*[ -/]*([@-~])?/.exec(input);
    if (escape && !escape[1] && escape[0].length === input.length) break;
    const name = escape && KEYS[escape[0]];
    if (name) events.push({name});
    index += escape ? escape[0].length : 1;
  }
  return {events, rest:text.slice(index)};
}
