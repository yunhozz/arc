import {VERBOSE_KINDS} from './model.mjs';

export function maskSecrets(text) {
  const secretName = /(?:password|passwd|pass|secret|token|api[_-]?key|access_key|private_key|auth)$/i;
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g, '***')
    .replace(/:\/\/[^\s/@:]+:[^\s/@]*@/g, '://***@')
    .replace(/\bAuthorization[^\S\r\n]*:[^\S\r\n]*(?:[A-Za-z]+[^\S\r\n]+)?[^\s"']+/gi, 'Bearer ***')
    .replace(/\bBearer[^\S\r\n]+[^\s"']+/gi, 'Bearer ***')
    .replace(/pair-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}/gi, '***')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35})/g, '***')
    .replace(/(["'])([A-Za-z_][\w-]*)\1([^\S\r\n]*:[^\S\r\n]*)("[^"\r\n]*(?:"|(?=[\r\n]|$))|'[^'\r\n]*(?:'|(?=[\r\n]|$))|[^\s"',;}]+)/g,
      (match, quote, key, separator) => secretName.test(key) ? `${quote}${key}${quote}${separator}***` : match)
    .replace(/(^|[^\w-])([A-Za-z_][\w-]*)([^\S\r\n]*[=:][^\S\r\n]*)("[^"\r\n]*(?:"|(?=[\r\n]|$))|'[^'\r\n]*(?:'|(?=[\r\n]|$))|[^\s"',;]+)/g,
      (match, prefix, key, separator) => secretName.test(key) ? `${prefix}${key}${separator}***` : match)
    .replace(/(?<![\w-])--([A-Za-z_][\w-]{0,63})([ \t]+|=)("[^"\r\n]*(?:"|(?=[\r\n]|$))|'[^'\r\n]*(?:'|(?=[\r\n]|$))|[^\s"',;]+)/g,
      (match, key, separator) => secretName.test(key) ? `--${key}${separator}***` : match);
}

// Copies of the relay text. watch-policy.test.mjs compares them with what the runtime writes.
const PAIR_BEGIN = '<!-- arc-pair-message:begin -->';
const PAIR_END = '<!-- arc-pair-message:end -->';
const PAIR_TURN = 'ARC pair turn. Follow the approved assignment.';

function readablePairBlock(lines) {
  const body = lines.filter(Boolean);
  if (['```json','```'].includes(body[0]) && body.at(-1) === '```') { body.shift(); body.pop(); }
  try { JSON.parse(body.join('\n')); return true; } catch { return false; }
}

export function hidePairMessages(text) {
  if (!text.includes(PAIR_BEGIN) && !text.includes(PAIR_END)) return text;
  const lines = text.split(/\r\n|\r|\n/).map(line => line.trimEnd());
  // The instructions may quote marker examples, so only the last end marker closes them.
  const turn = lines.findIndex(line => line.startsWith(PAIR_TURN)), last = lines.lastIndexOf(PAIR_END);
  if (turn >= 0 && last > turn) lines.splice(turn, last - turn + 1, '[pair turn instructions hidden]');
  const kept = [];
  for (let i=0;i<lines.length;i++) {
    if (lines[i] === PAIR_END) continue;
    if (lines[i] !== PAIR_BEGIN) { kept.push(lines[i]); continue; }
    const end = lines.indexOf(PAIR_END, i + 1);
    if (end < 0) { kept.push('[pair message block incomplete, hidden]'); break; }
    if (!readablePairBlock(lines.slice(i + 1, end))) kept.push('[pair message block unreadable, hidden]');
    i = end;
  }
  return kept.join('\n');
}

export function sanitizeText(value) {
  if (typeof value !== 'string') return '';
  const plain = hidePairMessages(value
    .replace(/(?:\x1b\]|\u009d)[\s\S]*?(?:\x07|\x1b\\|\u009c|$)/g, '')
    .replace(/(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]/g, ''))
    .replace(/[\t\n\r\v\f]/g, ' ')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
    .replace(/\s+/gu, ' ').trim();
  return maskSecrets(plain);
}

export function sanitizeMessage(value) {
  if (typeof value !== 'string') return '';
  const plain = hidePairMessages(value
    .replace(/(?:\x1b\]|\u009d)[\s\S]*?(?:\x07|\x1b\\|\u009c|$)/g, '')
    .replace(/(?:\x1b\[|\u009b)[0-?]*[ -/]*[@-~]/g, ''))
    .replace(/\r\n|\r|\u2028|\u2029/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
    .split('\n').map(line => line.trimEnd()).join('\n')
    .replace(/^\n+|\n+$/g, '');
  return maskSecrets(plain);
}

export function clipCodePoints(text, max) {
  const points = [...text];
  const limit = Math.max(0, Math.floor(max));
  if (points.length <= limit) return {text, truncated:false};
  return {text:limit === 0 ? '' : points.slice(0, limit - 1).join('') + '…', truncated:true};
}

export function isVisible(kind, verbose) {
  return Boolean(verbose) || !VERBOSE_KINDS.includes(kind);
}
