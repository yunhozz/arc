import {constants} from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {openNoFollow} from '../runtime/host-native.mjs';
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
  const text = sanitizeText(`${record.pairId} ${detail}`);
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

const PAIR_ID = /^pair-[0-9a-f]{12}$/;
const MESSAGE_FILE = /^([1-9]\d*)\.json$/;
const END_STATES = ['passed','escalated','failed','cancelled'];
const MESSAGE_KINDS = ['work_done','verdict','question','answer','hold','escalate','submitted'];
const missing = error => ['ENOENT','ENOTDIR'].includes(error.code);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0;
const date = value => text(value) && Number.isFinite(Date.parse(value));
const fingerprint = stat => stat ? `${stat.mtimeMs}:${stat.size}:${stat.ino}` : '';

export function parsePairLenient(value, pairId) {
  const realpath = value?.target?.realpath;
  const target = text(realpath) && path.isAbsolute(realpath) ? realpath : null;
  if (!target || value.version !== 1 || value.pairId !== pairId || !text(value.kind)
      || !['open','paused',...END_STATES].includes(value.state) || !date(value.createdAt) || !date(value.updatedAt)
      || !Array.isArray(value.members) || !value.members.length
      || !value.members.every(member => text(member?.role) && text(member?.platform))) return {target,record:null};

  const {version,kind,state,createdAt,updatedAt} = value;
  const record = {version,pairId,kind,state,createdAt,updatedAt,target:{realpath:target},
    members:value.members.map(({role,platform,part,route}) => ({role,platform,...present({
      part:text(part) ? part : null, route:text(route) ? route : null,
    })}))};
  for (const key of ['pauseReason','endReason','workflowId','taskId','cwd']) {
    if (text(value[key]) || value[key] === null) record[key] = value[key];
  }
  return {target,record};
}

async function readJson(file) {
  const handle = await openNoFollow(file,constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > WATCH_LIMITS.pairFileBytesMax) throw Error('Invalid pair file');
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const {bytesRead} = await handle.read(buffer,size,buffer.length - size,size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size !== stat.size) throw Error('Pair file changed during read');
    return JSON.parse(buffer.toString('utf8',0,size));
  } finally {
    await handle.close();
  }
}

async function statIfPresent(file) {
  try { return await fs.lstat(file); }
  catch (error) {
    if (!missing(error)) throw error;
    return null;
  }
}

function stateChange(previous, next) {
  if (next.state === 'open') return previous?.state === 'paused' ? 'resumed' : null;
  if (next.state === 'paused') {
    return previous?.state === 'paused' && previous.pauseReason === next.pauseReason ? null : 'paused';
  }
  return END_STATES.includes(previous?.state) ? null : 'ended';
}

async function readNewMessages(directory, id, state, add, warn) {
  let names;
  try { names = directory ? await fs.readdir(directory) : []; }
  catch (error) {
    if (!missing(error)) return false;
    names = [];
  }
  const sequences = names.map(name => Number(MESSAGE_FILE.exec(name)?.[1])).filter(Number.isSafeInteger);
  const presentSequences = new Set(sequences);
  for (const seq of state.failures.keys()) if (!presentSequences.has(seq)) state.failures.delete(seq);
  for (const seq of sequences.sort((a,b) => a - b)) {
    if (state.done.has(seq)) continue;
    try {
      const message = await readJson(path.join(directory,`${seq}.json`));
      if (message?.version !== 1 || message.pairId !== id || message.seq !== seq || !text(message.from)
          || !(text(message.to) || message.to === null) || !MESSAGE_KINDS.includes(message.kind)
          || !object(message.body) || !date(message.createdAt)) throw Error('Invalid pair message');
      add(message);
      state.done.add(seq);
      state.failures.delete(seq);
    } catch (error) {
      if (missing(error)) {
        state.failures.delete(seq);
        continue;
      }
      const failures = (state.failures.get(seq) ?? 0) + 1;
      if (failures >= WATCH_LIMITS.pairReadFailureMax) {
        warn(`pair message unreadable: ${id} message ${seq}`,false);
        state.done.add(seq);
        state.failures.delete(seq);
      } else {
        state.failures.set(seq,failures);
      }
    }
  }
  return true;
}

export function createPairIndex({userHome}) {
  const root = path.join(userHome,'.arc','pairs');
  const states = new Map();

  return {async scan({now,history,inScope,wants}) {
    const events = [], notices = [];
    let ids = [];
    try {
      if ((await statIfPresent(root))?.isDirectory()) ids = (await fs.readdir(root)).filter(id => PAIR_ID.test(id));
    } catch (error) {
      if (!missing(error)) throw error;
    }
    const existing = new Set(ids);
    for (const id of states.keys()) if (!existing.has(id)) states.delete(id);
    for (const id of ids) {
      const directory = path.join(root,id), file = path.join(directory,'pair.json');
      const messages = path.join(directory,'messages');
      if (!states.has(id)) states.set(id,{signature:undefined,parsed:null,fresh:false,record:null,since:undefined,
        done:new Set(),failures:new Map(),noticed:new Set()});
      const state = states.get(id);
      const warn = (text, verboseOnly) => {
        if (state.noticed.has(text)) return;
        state.noticed.add(text);
        notices.push({text,verboseOnly});
      };
      let messageStat;
      try {
        if (!(await statIfPresent(directory))?.isDirectory()) {
          states.delete(id);
          continue;
        }
        const recordStat = await statIfPresent(file);
        if (!recordStat) continue;
        messageStat = await statIfPresent(messages);
        const signature = `${fingerprint(recordStat)}|${fingerprint(messageStat)}`;
        if (state.signature !== signature) {
          state.parsed = parsePairLenient(await readJson(file),id);
          state.signature = signature;
          state.fresh = true;
        }
      } catch (error) {
        if (!missing(error)) warn(`pair record unreadable: ${id}`,true);
        continue;
      }
      const {target,record} = state.parsed;
      if (!target) {
        warn(`pair record unreadable: ${id}`,true);
        continue;
      }
      if (!inScope(target)) continue;
      if (!record) {
        warn(`pair record not supported: ${id}`,false);
        continue;
      }
      if (!wants(record) || (!state.fresh && !state.failures.size)) continue;
      // The first sight decides how far back this pair is shown.
      state.since ??= history ? now - WATCH_LIMITS.historyWindowMs : now;
      const add = event => { if (Date.parse(event.ts) >= state.since) events.push(event); };
      if (!state.record) add({ts:record.createdAt,record,pairEvent:'opened'});
      const messagesRead = await readNewMessages(messageStat?.isDirectory() ? messages : null,id,state,
        message => add({ts:message.createdAt,record,message}),warn);
      const change = stateChange(state.record,record);
      if (change) add({ts:record.updatedAt,record,pairEvent:change});
      state.record = record;
      state.fresh = !messagesRead;
    }
    return {events,notices};
  }};
}
