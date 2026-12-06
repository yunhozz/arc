import test from 'node:test';
import assert from 'node:assert/strict';
import {displayWidth, renderHuman} from '../../lib/watch/render.mjs';
import {createWatchViewport, decodeWatchInput} from '../../lib/watch/viewport.mjs';

const event = text => ({kind:'event', text});
const events = count => Array.from({length:count}, (_, index) => event(String(index + 1)));
const status = ['watching', 'working…'];
const dimensions = {columns:42, rows:6, color:false};

function viewport(items = [], options = {}) {
  const view = createWatchViewport({renderItem:item => [item.text], ...options});
  view.layout({width:42, bodyRows:4});
  view.push(items);
  return view;
}

test('follows new events at the bottom', () => {
  const view = viewport(events(5));
  assert.deepEqual(view.frame(status, dimensions), {
    lines:['2','3','4','5', ...status], pill:null,
  });
  view.push([event('6')]);
  assert.equal(view.atBottom(), true);
  assert.deepEqual(view.frame(status, dimensions).lines, ['3','4','5','6', ...status]);
});

test('scrolled view keeps its top line when events arrive and shows the pill', () => {
  const view = viewport(events(7));
  view.scroll(-2);
  assert.deepEqual(view.frame(status, dimensions).lines.slice(0, 3), ['2','3','4']);
  view.push([event('8/9')]);
  const {lines, pill} = view.frame(status, dimensions);
  assert.deepEqual(lines.slice(0, 3), ['2','3','4']);
  assert.deepEqual(pill, {row:3, from:7, to:35});
  assert.equal(lines[pill.row].trimStart(), '[ ↓ Jump to bottom (click) ]');
  assert.equal(view.atBottom(), false);
});

test('pill text is exact and has no escapes without color', () => {
  const view = viewport(events(5));
  view.home();
  const {lines, pill} = view.frame(status, dimensions);
  assert.equal(lines[pill.row], '       [ ↓ Jump to bottom (click) ]');
  assert.doesNotMatch(lines.join('\n'), /\x1b/);
  const colored = view.frame(status, {...dimensions, color:true}).lines[pill.row];
  assert.match(colored, /\x1b\[[0-9;]+m/);
  assert.equal(colored.replace(/\x1b\[[0-9;]+m/g, ''), lines[pill.row]);
});

test('hitPill selects only the pill text and end returns to bottom', () => {
  const view = viewport(events(7));
  view.home();
  assert.equal(view.hitPill(3, 7), false);
  view.frame(status, dimensions);
  assert.equal(view.hitPill(3, 6), false);
  assert.equal(view.hitPill(3, 7), true);
  assert.equal(view.hitPill(3, 34), true);
  assert.equal(view.hitPill(3, 35), false);
  assert.equal(view.hitPill(2, 7), false);
  assert.equal(view.hitPill(4, 7), false);
  view.end();
  assert.equal(view.atBottom(), true);
  assert.deepEqual(view.frame(status, dimensions).lines, ['4','5','6','7', ...status]);
  assert.equal(view.hitPill(3, 7), false);
});

test('pointer redraws the colored pill only when rendered hover changes', () => {
  const view = viewport(events(7));
  const draw = () => view.frame(status, {...dimensions, color:true});
  view.home();
  const normal = draw();

  assert.equal(view.point?.(3, 7), true);
  const hovered = draw();
  assert.deepEqual(hovered.pill, {row:3, from:7, to:35, hover:true});
  assert.equal(hovered.lines[3], '       \x1b[100m[ ↓ Jump to bottom (click) ]\x1b[0m');
  assert.equal(view.point(3, 34), false);
  assert.deepEqual(draw(), hovered);
  assert.equal(view.point(3, 35), true);
  assert.deepEqual(draw(), normal);
  assert.match(normal.lines[3], /\x1b\[7m/);
  assert.equal(view.unpoint(), false);

  assert.equal(view.point(3, 7), true);
  assert.equal(view.unpoint(), false);
  assert.deepEqual(draw(), normal);
  assert.equal(view.point(3, 7), true);
  assert.deepEqual(draw(), hovered);
  assert.equal(view.unpoint(), true);
  assert.deepEqual(draw(), normal);
});

test('pointing at a colorless pill keeps its plain appearance', () => {
  const view = viewport(events(7));
  view.home();
  const draw = () => view.frame(status, dimensions);
  draw();
  assert.equal(view.point?.(3, 7), false);
  const {lines, pill} = draw();
  assert.deepEqual(pill, {row:3, from:7, to:35});
  assert.equal(lines[3], '       [ ↓ Jump to bottom (click) ]');
  assert.equal(view.point(3, 8), false);
  assert.equal(view.point(3, 35), false);
  assert.equal(view.unpoint(), false);
});

test('scroll moves by three lines for wheel deltas and one for arrow deltas', () => {
  const view = viewport(events(12));
  const top = () => view.frame(status, dimensions).lines[0];
  assert.equal(top(), '9');
  view.scroll(-3);
  assert.equal(top(), '6');
  view.scroll(-1);
  assert.equal(top(), '5');
  view.scroll(1);
  assert.equal(top(), '6');
  view.scroll(3);
  assert.equal(top(), '9');
});

test('page moves by the body row count and both extremes clamp', () => {
  const view = viewport(events(14));
  const top = () => view.frame(status, dimensions).lines[0];
  view.page(-1);
  assert.equal(top(), '7');
  view.page(1);
  assert.equal(top(), '11');
  view.home();
  view.scroll(-100);
  assert.equal(top(), '1');
  view.end();
  view.scroll(100);
  assert.equal(top(), '11');
  assert.equal(view.atBottom(), true);
});

test('limit drops oldest events and clamps offset', () => {
  const view = viewport([event('1'), event('2'), event('3')], {
    limit:3, renderItem:item => [item.text, item.text + ' continued'],
  });
  view.home();
  view.push([event('4')]);
  assert.deepEqual(view.history(), ['2','2 continued','3','3 continued','4','4 continued']);
  assert.equal(view.frame(status, dimensions).lines[0], '2');
  view.scroll(1);
  assert.equal(view.frame(status, dimensions).lines[0], '2 continued');
  view.end();
  assert.equal(view.frame(status, dimensions).lines[0], '3');
});

test('default limit retains only the newest 5000 events and keeps brief items', () => {
  const view = viewport([{kind:'brief', text:'brief'}, ...events(5000)]);
  view.scroll(-4995);
  assert.equal(view.frame(status, dimensions).lines[0], '2');
  view.push([event('5001')]);
  assert.equal(view.history().length, 5001);
  assert.deepEqual(view.history().slice(0, 3), ['brief','2','3']);
  assert.equal(view.history().at(-1), '5001');
  assert.equal(view.frame(status, dimensions).lines[0], '2');
});

test('layout rewraps at a new width and keeps the top event while scrolled', () => {
  const view = viewport(['aaaabb','ccccdd','eeeeff','gggghh','iiiijj'].map(event), {
    renderItem:(item, width) => item.text.match(new RegExp('.{1,' + width + '}', 'g')),
  });
  view.layout({width:4, bodyRows:4});
  view.home();
  view.scroll(3);
  assert.equal(view.frame(status, dimensions).lines[0], 'dd');
  view.layout({width:4, bodyRows:4});
  assert.equal(view.frame(status, dimensions).lines[0], 'dd');
  view.push([event('kkkkll')]);
  assert.equal(view.frame(status, dimensions).lines[0], 'dd');
  view.layout({width:3, bodyRows:5});
  assert.deepEqual(view.frame(status, {...dimensions, rows:7}).lines.slice(0, 2), ['ccc','cdd']);
  assert.deepEqual(view.history().slice(0, 4), ['aaa','abb','ccc','cdd']);
});

test('changing only the body height keeps the scrolled top line inside a multiline event', () => {
  const message = Array.from({length:30}, (_, index) => `line ${index + 1}`).join('\n');
  const view = viewport([event(message)], {renderItem:item => item.text.split('\n')});
  view.home();
  view.scroll(14);
  assert.equal(view.frame(status, dimensions).lines[0], 'line 15');

  view.layout({width:42, bodyRows:5});
  assert.equal(view.frame(['watching'], dimensions).lines[0], 'line 15');
  view.layout({width:42, bodyRows:4});
  assert.equal(view.frame(status, dimensions).lines[0], 'line 15');
});

const withoutSgr = line => line.replace(/\x1b\[[0-9;]*m/g, '');

const referenceGraphemes = new Intl.Segmenter(undefined, {granularity:'grapheme'});

function referenceClipFrameLine(line, maxWidth) {
  let result = '', used = 0;
  for (const part of line.split(/(\x1b\[[0-9;:]*m)/)) {
    if (part.startsWith('\x1b[')) {
      result += part;
      continue;
    }
    for (const {segment} of referenceGraphemes.segment(part)) {
      const size = displayWidth(segment);
      if (used + size > maxWidth) return result + '\x1b[0m';
      result += segment;
      used += size;
    }
  }
  return result;
}

test('frame lines are byte-identical to the reference clipper', () => {
  const corpus = [
    '', 'ASCII', '1234567', '12345678', '123456789',
    '\x1b[38:5:42mabcdefghi\x1b[0m', 'abc\x1b[2mdefghij\x1b[0m',
    '한글漢字', 'e\u0301e\u0301', 'a👩‍💻b', 'a✈\uFE0Fb', '\uFE0F',
    'a\tb\x00c\r\n', '\x1b[2Jtext\x1b[0m more',
  ];
  const view = viewport([...corpus, 'tail'].map(event));
  view.layout({width:40, bodyRows:corpus.length + 1});
  const rows = corpus.length * 2 + 1;
  for (const columns of [1, 3, 9, 20, 40]) {
    const expected = lines => lines.map(line => referenceClipFrameLine(line, columns - 1));
    const frame = view.frame(corpus, {columns, rows, color:true});
    assert.deepEqual(frame, {lines:expected([...corpus, 'tail', ...corpus]), pill:null}, 'columns=' + columns);

    view.layout({width:40, bodyRows:corpus.length});
    view.home();
    const pillText = '[ ↓ Jump to bottom (click) ]';
    const from = Math.max(0, Math.floor((columns - displayWidth(pillText)) / 2));
    for (const color of [false, true]) {
      const label = color ? '\x1b[7m' + pillText + '\x1b[0m' : pillText;
      const {lines} = view.frame(corpus, {columns, rows:rows - 1, color});
      assert.deepEqual(lines, expected([...corpus.slice(0, -1), ' '.repeat(from) + label, ...corpus]),
        'scrolled columns=' + columns + ', color=' + color);
    }
    view.end();
    view.layout({width:40, bodyRows:corpus.length + 1});
  }
});

test('width cache follows relayout', t => {
  const narrow = '짧은 줄';
  const wide = '폭이 더 긴 줄';
  const originalSegment = Intl.Segmenter.prototype.segment;
  const measured = [];
  t.mock.method(Intl.Segmenter.prototype, 'segment', function (text) {
    if (text === narrow || text === wide) measured.push(text);
    return originalSegment.call(this, text);
  });
  const view = createWatchViewport({renderItem:(_item, width) => [width === 5 ? narrow : wide]});
  const frame = columns => view.frame([], {columns, rows:1, color:false}).lines;

  view.layout({width:5, bodyRows:1});
  view.push([event('entry')]);
  assert.deepEqual(measured, []);
  assert.deepEqual(frame(21), [narrow]);
  assert.deepEqual(frame(21), [narrow]);

  view.layout({width:10, bodyRows:1});
  assert.deepEqual(frame(21), [wide]);
  assert.deepEqual(frame(21), [wide]);
  assert.deepEqual(measured, [narrow, wide]);
  assert.deepEqual(frame(6), ['폭이 \x1b[0m']);
});

test('a 40-column frame clips long body and status lines while keeping a clickable pill', () => {
  const columns = 40;
  const message = {kind:'prompt', platform:'codex', text:'한글'.repeat(35), ts:'invalid'};
  const view = createWatchViewport({renderItem:(item, width) => renderHuman(item, {width, wrap:true, color:true}).split('\n')});
  view.layout({width:columns - 1, bodyRows:3});
  view.push(Array(5).fill(message));
  view.scroll(-1);
  const plainStatus = 'Watching '.repeat(10);
  const {lines, pill} = view.frame([`\x1b[2m${plainStatus}\x1b[0m`, plainStatus], {columns, rows:5, color:true});

  assert.equal(lines.length,5);
  for (const line of lines) assert.ok(displayWidth(withoutSgr(line)) <= 39, JSON.stringify(line));
  assert.match(lines[0], /\x1b\[[0-9;]+m.*한.*\x1b\[0m$/);
  assert.equal(lines[3], `\x1b[2m${plainStatus.slice(0,39)}\x1b[0m`);
  assert.equal(lines[4], `${plainStatus.slice(0,39)}\x1b[0m`);
  assert.equal(view.hitPill(pill.row, pill.to - 1), true);
  assert.equal(view.hitPill(pill.row, pill.to), false);
});

test('a 20-column frame accepts clicks only on the visible part of the clipped pill', () => {
  const view = viewport(events(7));
  view.home();
  const {lines, pill} = view.frame(status, {...dimensions, columns:20, color:true});

  assert.equal(lines.length,6);
  assert.deepEqual(pill, {row:3, from:0, to:19});
  assert.equal(lines[pill.row], '\x1b[7m[ ↓ Jump to bottom \x1b[0m');
  assert.equal(view.hitPill(3, 0), true);
  assert.equal(view.hitPill(3, 18), true);
  assert.equal(view.hitPill(3, 19), false);
});

test('a 20-column frame highlights only the visible part of the clipped pill', () => {
  const view = viewport(events(7));
  view.home();
  const draw = () => view.frame(status, {...dimensions, columns:20, color:true});
  draw();
  assert.equal(view.point?.(3, 18), true);
  const {lines, pill} = draw();
  assert.deepEqual(pill, {row:3, from:0, to:19, hover:true});
  assert.equal(lines[3], '\x1b[100m[ ↓ Jump to bottom \x1b[0m');
  assert.equal(view.point(3, 19), true);
  assert.equal(draw().lines[3], '\x1b[7m[ ↓ Jump to bottom \x1b[0m');
});

test('clear empties history and offset', () => {
  const view = viewport([{kind:'brief', text:'brief'}, ...events(7)]);
  view.home();
  view.clear();
  assert.deepEqual(view.history(), []);
  assert.equal(view.atBottom(), true);
  assert.deepEqual(view.frame(status, dimensions), {lines:['','','','', ...status], pill:null});
});

test('history excludes status and pill and includes brief', () => {
  const view = viewport([{kind:'brief', text:'brief'}, ...events(6)]);
  view.home();
  assert.ok(view.frame(status, dimensions).pill);
  assert.deepEqual(view.history(), ['brief','1','2','3','4','5','6']);
});

test('frame always returns exactly rows lines', () => {
  const view = viewport();
  assert.equal(view.frame(status, dimensions).lines.length, 6);
  view.push(events(6));
  view.home();
  assert.deepEqual(view.frame(status, {...dimensions, rows:1}), {lines:['watching'], pill:null});
  assert.deepEqual(view.frame(status, {...dimensions, rows:0}), {lines:[], pill:null});
});

test('decodeWatchInput maps CSI and SS3 navigation keys and control keys', () => {
  const keys = [
    ['\x1b[A','up'], ['\x1bOA','up'], ['\x1b[B','down'], ['\x1bOB','down'],
    ['\x1b[5~','pageup'], ['\x1b[6~','pagedown'],
    ['\x1b[H','home'], ['\x1bOH','home'], ['\x1b[1~','home'], ['\x1b[7~','home'],
    ['\x1b[F','end'], ['\x1bOF','end'], ['\x1b[4~','end'], ['\x1b[8~','end'],
    ['\x0c','clear'], ['\x1b\x03','interrupt'],
  ];
  assert.deepEqual(decodeWatchInput(keys.map(([input]) => input).join('')), {
    events:keys.map(([, name]) => ({name})), rest:'',
  });
});

test('decodeWatchInput maps clicks and both wheel directions and ignores mouse release', () => {
  assert.deepEqual(decodeWatchInput('\x1b[<0;12;3M\x1b[<0;12;3m\x1b[<64;1;1M\x1b[<65;1;1M'), {
    events:[
      {name:'click', row:2, col:11},
      {name:'wheel', direction:'up', row:0, col:0},
      {name:'wheel', direction:'down', row:0, col:0},
    ],
    rest:'',
  });
});

test('decodeWatchInput maps SGR motion to a move', () => {
  assert.deepEqual(decodeWatchInput('\x1b[<35;10;5M'), {
    events:[{name:'move', row:4, col:9}], rest:'',
  });
});

test('decodeWatchInput keeps partial escape and mouse sequences in rest', () => {
  for (const partial of ['\x1b', '\x1b[', '\x1b[5', '\x1bO', '\x1b[<0;1', '\x1b[M ']) {
    assert.deepEqual(decodeWatchInput('\x1bOA' + partial), {events:[{name:'up'}], rest:partial});
  }
  const {rest} = decodeWatchInput('\x1b[<0;1');
  assert.deepEqual(decodeWatchInput(rest + '2;3M'), {events:[{name:'click', row:2, col:11}], rest:''});
});

test('decodeWatchInput discards unknown escapes without swallowing Ctrl-C', () => {
  const unknown = 'text\x1b[2~\x1bOQ\x1bé\x1bx\x1b[M !!';
  assert.deepEqual(decodeWatchInput(unknown), {events:[], rest:''});
  for (const prefix of ['\x1b', '\x1b[', '\x1b[<0;1', '\x1b[M ', unknown]) {
    assert.deepEqual(decodeWatchInput(prefix + '\x03'), {events:[{name:'interrupt'}], rest:''});
  }
});
