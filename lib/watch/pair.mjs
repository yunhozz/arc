import {roleFromName} from './labels.mjs';
import {WATCH_LIMITS} from './model.mjs';
import {sanitizeText, sanitizeMessage, clipCodePoints} from './policy.mjs';

const list = value => Array.isArray(value) ? value : [];
const joinText = (values, separator) => values.map(sanitizeText).filter(Boolean).join(separator);
const verdictResult = body => ['pass','fail'].includes(body?.result) ? body.result : null;

function groupedResults(entries, idKey, resultKey, order) {
  return order.flatMap(result => {
    const ids = joinText(list(entries).filter(entry => entry?.[resultKey] === result).map(entry => entry[idKey]), ', ');
    return ids ? [`${ids} ${result}`] : [];
  });
}

export function pairMessageLines({kind, body}, {verbose = false} = {}) {
  const lines = [];
  const clip = text => verbose ? text : clipCodePoints(text, WATCH_LIMITS.pairTextMax).text;
  const line = value => {
    const text = sanitizeText(value);
    if (text) lines.push(clip(text));
  };
  const prose = value => {
    lines.push(...clip(sanitizeMessage(value)).split('\n').filter(Boolean));
  };
  body ??= {};

  switch (kind) {
    case 'work_done': {
      prose(body.summary);
      const files = joinText(list(body.changedPaths), ', ');
      const exits = list(body.focusedChecks).map(check => check?.exitCode).filter(Number.isSafeInteger);
      line([
        files && `files: ${files}`,
        exits.length && `ran ${exits.length} ${exits.length === 1 ? 'check' : 'checks'}: exit ${exits.join(', ')}`,
      ].filter(Boolean).join(' · '));
      break;
    }
    case 'verdict': {
      const resolved = joinText(list(body.resolvedFindingIds), ', ');
      line([
        verdictResult(body)?.toUpperCase(),
        ...groupedResults(body.checks, 'checkId', 'run', ['passed','failed','not_run']),
        ...groupedResults(body.criteria, 'id', 'verdict', ['proven','unmet','unverified']),
        resolved && `resolved ${resolved}`,
      ].filter(Boolean).join(' · '));
      const findings = list(body.findings).flatMap(finding => {
        const title = joinText([finding?.id, finding?.severity, finding?.location, finding?.summary], ' ');
        const expected = sanitizeText(finding?.expected), actual = sanitizeText(finding?.actual);
        const comparison = [expected && `expected ${expected}`, actual && `actual ${actual}`].filter(Boolean).join(' · ');
        return title || comparison ? [{title, comparison}] : [];
      });
      const visible = verbose ? findings : findings.slice(0, WATCH_LIMITS.pairFindingsMax);
      for (const {title, comparison} of visible) {
        line(title);
        line(comparison);
      }
      const more = findings.length - visible.length;
      if (more) line(`${more} more ${more === 1 ? 'finding' : 'findings'}`);
      break;
    }
    case 'question':
    case 'answer': {
      const entries = kind === 'question' ? body.questions : body.answers;
      prose(list(entries).map(entry => entry?.text).filter(text => typeof text === 'string').join('\n'));
      break;
    }
    case 'hold':
    case 'escalate': {
      line(joinText([kind.toUpperCase(),body.reason], ' '));
      prose(body.detail);
      const needs = sanitizeText(body.needs);
      if (kind === 'hold' && needs) line(`needs: ${needs}`);
      break;
    }
    case 'submitted':
      prose(body.summary);
      break;
  }
  return lines;
}

const shortRole = name => roleFromName(name) ?? name;
const present = fields => Object.fromEntries(Object.entries(fields).filter(([,value]) => value != null));
const common = record => present({v:1,source:'pair',kind:'pair',label:record.pairId,pairId:record.pairId,pairKind:record.kind,
  workflowId:record.workflowId,taskId:record.taskId,cwd:record.cwd});

export function pairStateEvent(record, pairEvent, ts) {
  const ended = pairEvent === 'ended', reason = ended ? record.endReason : pairEvent === 'paused' ? record.pauseReason : null;
  const detail = {
    opened:`opened · ${record.kind} · ${record.members.map(({role}) => shortRole(role).toUpperCase()).join(', ')}`,
    paused:`paused: ${reason}`, resumed:'resumed', ended:`ended: ${record.state}${reason ? ` (${reason})` : ''}`,
  }[pairEvent];
  const text = `${record.pairId} ${detail}`;
  return {...common(record),ts,pairEvent,...present({state:ended ? record.state : null,reason}),text,lines:[text]};
}

export function pairMessageEvent(record, message, {verbose = false} = {}) {
  const {kind, body, seq, from, to, createdAt} = message;
  return {...common(record),ts:createdAt,pairEvent:'message',seq,from:shortRole(from),messageKind:kind,...present({
    platform:record.members.find(({role}) => role === from)?.platform, to:to ? shortRole(to) : null,
    result:kind === 'verdict' ? verdictResult(body) : null,
    reason:['hold','escalate'].includes(kind) ? sanitizeText(body?.reason) || null : null,
  }),text:pairMessageLines(message,{verbose:true}).join('\n'),lines:pairMessageLines(message,{verbose})};
}
