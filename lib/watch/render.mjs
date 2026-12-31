import path from 'node:path';
import {modelDisplayName} from '../models/display-name.mjs';
import {WATCH_LIMITS, MESSAGE_KINDS} from './model.mjs';
import {sanitizeText, sanitizeMessage, clipCodePoints} from './policy.mjs';
import {realPath} from './scope.mjs';
import {renderMarkdown} from './markdown.mjs';
import {displayWidth, wrapLine, wrapLineRanges} from './text-width.mjs';

export {displayWidth, wrapLine} from './text-width.mjs';

function sanitizeHeaderText(value) {
  return sanitizeText(value).replace(/\p{Cf}/gu, '');
}

const roleLabels = new Map([
  ['scouter','SCOUTER'], ['architect','ARCHITECT'], ['planner','PLANNER'], ['implementer','IMPLEMENTER'],
  ['tester','TESTER'], ['reviewer','REVIEWER'], ['orchestrator','ORCHESTRATOR'],
]);
const roleBadgeColors = new Map([
  ['scouter','1;38;5;16;48;5;117'], ['architect','1;38;5;231;48;5;30'], ['planner','1;38;5;231;48;5;98'],
  ['implementer','1;38;5;16;48;5;214'], ['tester','1;38;5;16;48;5;228'],
  ['reviewer','1;38;5;231;48;5;161'], ['orchestrator','1;38;5;16;48;5;255'],
]);
const pairResultColors = new Map([['PASS','32'], ['FAIL','31'], ['ESCALATE','31'], ['HOLD','33']]);
export const PLATFORM_COLORS = Object.freeze({codex:'36', claude:'38;5;208', gemini:'38;5;135', other:'2'});

// Compare both the lexical root and its real path (e.g. /tmp and /private/tmp).
export function displayPath(file, root) {
  if (!root || !path.isAbsolute(root) || !path.isAbsolute(file)) return file;
  for (const base of [path.resolve(root), realPath(root)]) {
    if (file === base || file.startsWith(base.endsWith(path.sep) ? base : base + path.sep)) {
      const relative = path.relative(base,file).split(path.sep).join('/');
      return path.basename(root) + (relative ? '/' + relative : '');
    }
  }
  return file;
}

export function tagColor(event) {
  if (event.kind === 'tool' && event.skill) return '38;5;110';
  if (event.kind === 'tool' && event.plugin) return '38;5;175';
  return ({command:'38;5;242', user:'32', prompt:'1;35', agent:'1;97', file_change:'33', file_create:'38;5;69', file_delete:'31', tool:'38;5;101', spawn:'38;5;141',
    dispatch:'38;5;137', pair:'1;38;5;223', approval:'1;4', turn_failed:'31', error:'31', tool_failed:'31'})[event.kind] ?? '2';
}

export function bodyColor(event) {
  const code = tagColor(event);
  return code.startsWith('38;5;') ? code : code.split(';').filter(value => value !== '1' && value !== '4').join(';');
}

export function kindTag(event) {
  if (event.kind === 'tool' && event.skill) return 'SKILL';
  if (event.kind === 'tool' && event.plugin) return 'PLUGIN';
  return ({command:'CMD', session:'SESSION', settings:'SETTINGS', turn_start:'TURN', turn_end:'END',
    turn_failed:'FAIL', user:'USER', prompt:'PROMPT', agent:'AGENT', reasoning:'THINK', tool:'TOOL',
    tool_failed:'TOOL!', file_change:'EDIT', file_create:'CREATE', file_delete:'DELETE', spawn:'SPAWN', approval:'APPROVE',
    dispatch:'DISPATCH', pair:'PAIR', error:'ERROR', other:'ITEM', notice:'NOTICE'})[event.kind] ?? 'ITEM';
}

function eventText(event, verbose) {
  if (event.kind === 'tool' || event.kind === 'tool_failed') {
    if (event.kind === 'tool' && event.skill) return sanitizeText(event.skill);
    if (event.kind === 'tool' && event.plugin) return [event.plugin, event.tool].map(sanitizeText).filter(Boolean).join(' ');
    if (event.kind === 'tool_failed' && (event.skill || event.plugin)) return [event.tool, event.skill || event.plugin].map(sanitizeText).filter(Boolean).join(' ');
    if (event.tool === 'arc' && /^batch(?: |$)/.test(event.text)) return sanitizeText(`arc_${event.text}`);
    return [event.tool, event.text].map(sanitizeText).filter(Boolean).join(' ');
  }
  if (event.kind !== 'dispatch') return sanitizeText(event.text);
  return sanitizeText([event.state, event.route, event.workflowId,
    event.reasons?.join(','), verbose && event.hostPlatform ? `host=${event.hostPlatform}` : undefined,
  ].filter(Boolean).join(' '));
}

// CREATE shows additions, EDIT the nonzero sides and DELETE nothing.
function countMarks(kind, counts) {
  const shown = value => Number.isInteger(value) && value > 0;
  return [
    ...(kind !== 'file_delete' && shown(counts?.added) ? [{text:`+${counts.added}`,code:'38;5;39'}] : []),
    ...(kind === 'file_change' && shown(counts?.removed) ? [{text:`-${counts.removed}`,code:'38;5;210'}] : []),
  ];
}

export function renderHuman(event, {width, color, verbose, wrap = false}) {
  let date = new Date(event.ts);
  if (Number.isNaN(date.getTime())) date = new Date(event.observedAt);
  const time = Number.isNaN(date.getTime()) ? '00:00:00' : date.toLocaleTimeString('en-GB', {hour12:false});
  const platform = sanitizeText(event.source === 'watch' ? 'watch' : event.platform?.toUpperCase() ?? 'arc').slice(0,6).padEnd(6);
  const tag = sanitizeText(kindTag(event)).padEnd(8);
  const prefix = `${time} ${platform} ${tag} `;
  const message = MESSAGE_KINDS.includes(event.kind);
  const fullLine = message || event.kind === 'file_change' || event.kind === 'file_create' || event.kind === 'file_delete';
  const text = message ? sanitizeMessage(event.text) : eventText(event, verbose);
  const roleName = event.kind === 'agent' ? roleLabels.get(event.role) : undefined;
  const indent = ' '.repeat([...prefix].length);
  const avail = width - Math.max([...prefix].length, displayWidth(prefix));
  const canWrap = wrap && avail >= WATCH_LIMITS.wrapMinBody;
  const paint = (value, code) => `\x1b[${code}m${value}\x1b[0m`;
  const paintedPrefix = () => {
    const platformColor = event.source === 'watch' ? PLATFORM_COLORS.other : PLATFORM_COLORS[event.platform] ?? PLATFORM_COLORS.other;
    return `${time} ${paint(platform, platformColor)} ${paint(tag.trimEnd(), tagColor(event))}`;
  };
  const padding = tag.slice(tag.trimEnd().length);
  const roleBadge = () => paint(` ${roleName} `,roleBadgeColors.get(event.role));
  if (event.kind === 'pair') {
    const tint = (value, by) => color ? paint(value,by) : value;
    const badge = name => color && roleBadgeColors.has(name) ? paint(` ${roleLabels.get(name)} `,roleBadgeColors.get(name)) : roleLabels.get(name) ?? sanitizeText(name);
    const word = event.messageKind === 'verdict' ? event.result?.toUpperCase()
      : ['hold','escalate'].includes(event.messageKind) ? event.messageKind.toUpperCase() : undefined;
    const body = (event.lines ?? [event.text]).map(sanitizeMessage).filter(Boolean).flatMap(line => canWrap ? wrapLine(line,avail) : [line]);
    const rows = body.map((line,i) => !i && word && line.startsWith(word) ? tint(word,pairResultColors.get(word)) + line.slice(word.length) : line);
    if (event.pairEvent === 'message') rows.unshift([event.from,event.to].filter(Boolean).map(badge).join(' ───→ '));
    return (color ? `${paintedPrefix()}${padding} ` : prefix) + rows.join('\n' + indent);
  }
  let suffix = '';
  if (roleName && event.headerModel) {
    const model = modelDisplayName(sanitizeHeaderText(event.headerModel));
    const effort = sanitizeHeaderText(event.headerEffort).toLowerCase();
    if (model) suffix = ' - ' + model + (effort ? ` (${effort})` : '');
    if (suffix && canWrap) {
      const remaining = avail - displayWidth(roleName) - (color ? 2 : 0);
      if (remaining < 8) suffix = '';
      else if (displayWidth(suffix) > remaining) {
        const [{to}] = wrapLineRanges(suffix, remaining - 1, {preserveWhitespace:true});
        suffix = suffix.slice(0,to) + '…';
      }
    }
  }
  if (color && fullLine && (event.kind === 'agent' || event.kind === 'prompt')) {
    const lines = text ? renderMarkdown(text, {width:canWrap ? avail : Infinity, baseCode:bodyColor(event)}) : [];
    if (text && roleName) lines.unshift(roleBadge() + (suffix ? paint(suffix,'2') : ''));
    const body = lines.map((line,i) => i && line ? indent + line : line).join('\n');
    return body ? `${paintedPrefix()}${padding} ${body}` : paintedPrefix();
  }

  const files = fullLine && !message ? (event.paths ?? []).map((file,i) =>
    ({name:sanitizeText(displayPath(file,event.root)), marks:countMarks(event.kind,event.counts?.[i])})).filter(({name}) => name) : [];
  const bullet = files.length >= 2 ? '• ' : '', hang = ' '.repeat(bullet.length);
  const bodyLines = message ? (text ? text.split('\n') : []) : fullLine
    ? [sanitizeText(event.text)].filter(Boolean) : [];
  if (roleName && bodyLines.length) bodyLines.unshift(roleName + suffix);
  const lines = (canWrap ? bodyLines.flatMap(line => wrapLine(line,avail)) : bodyLines).map(line => ({line,marks:[]}));
  for (const {name,marks} of files) {
    const room = avail - bullet.length;
    const pieces = canWrap ? wrapLine(name,room) : [name];
    lines.push(...pieces.map((piece,j) => ({line:(j ? hang : bullet) + piece,marks:[]})));
    // Counts stay together: beside the end of the name, or on their own line.
    const marksWidth = displayWidth(marks.map(mark => ' ' + mark.text).join(''));
    if (wrap && marks.length && displayWidth(pieces.at(-1)) + marksWidth > room) lines.push({line:'',hang,marks});
    else lines.at(-1).marks = marks;
  }
  const bodyText = (paintLine, paintMark) => lines.map(({line,hang:lead = '',marks},i) => !line && !marks.length ? ''
    : (i ? indent : '') + lead + [...(line ? [paintLine(line)] : []),...marks.map(paintMark)].join(' ')).join('\n');
  const plain = fullLine ? (message && !lines.length ? prefix.trimEnd() : prefix + bodyText(line => line, mark => mark.text)) : clipCodePoints(prefix + text, width).text;
  if (!color || (!fullLine && [...prefix].length > width)) return plain;
  const code = bodyColor(event);
  const clippedText = [...plain].slice([...prefix].length).join('');
  if (message && !text) return paintedPrefix();
  const body = fullLine ? bodyText(line => code ? paint(line,code) : line, mark => paint(mark.text,mark.code))
    : code && clippedText ? paint(clippedText, code) : clippedText;
  return `${paintedPrefix()}${padding} ${body}`;
}

export function renderJson(event) {
  const fields = ['ts','observedAt','platform','source','origin','sessionId','parentId','depth',
    'label','role','dispatchId','workflowId','kind','text','truncated','exitCode','tool','skill','plugin','paths','inferred',
    'model','effort','approval','state','reasons','route','hostPlatform','cwd',
    'pairId','pairKind','pairEvent','seq','from','to','messageKind','result','reason','taskId'];
  const output = {v:1};
  for (const key of fields) {
    const value = event[key];
    if (value == null) continue;
    if (key === 'platform' && event.source === 'watch') continue;
    if (key === 'truncated' && MESSAGE_KINDS.includes(event.kind)) continue;
    if (key === 'text' && MESSAGE_KINDS.includes(event.kind)) {
      output.text = sanitizeMessage(value);
    } else if (key === 'text') {
      const clipped = clipCodePoints(sanitizeText(value), WATCH_LIMITS.jsonTextMax);
      output.text = clipped.text;
      if (clipped.truncated) output.truncated = true;
    } else if (key === 'truncated') {
      if (value || output.truncated) output.truncated = true;
    } else if (Array.isArray(value)) {
      output[key] = value.filter(item => item != null).map(item => sanitizeText(item));
    } else {
      output[key] = typeof value === 'string' ? sanitizeText(value) : value;
    }
  }
  return JSON.stringify(output);
}
