import path from 'node:path';
import fsp from 'node:fs/promises';
import {WATCH_LIMITS as L, MESSAGE_KINDS, classifyMessageKind} from './model.mjs';
import {sanitizeText, sanitizeMessage, isVisible} from './policy.mjs';
import {topLabel, childLabel, dispatchLabel, roleFromName} from './labels.mjs';
import {createCodexState, normalizeCodexLine, codexLineCwd} from './normalize-codex.mjs';
import {createClaudeState, normalizeClaudeLine, parseClaudeAgentMeta, claudeLineCwd} from './normalize-claude.mjs';
import {createTail, readTail, readHead, readLatestCwd} from './tail.mjs';
import {refreshScope, inScope, claudeDirPrefixes, realPath} from './scope.mjs';
import {listCodexRollouts, readCodexMeta} from './discover-codex.mjs';
import {createClaudeDiscovery, readClaudeHead} from './discover-claude.mjs';
import {createDispatchIndex} from './dispatch.mjs';
import {createPairIndex, pairMessageEvent, pairStateEvent} from './pair.mjs';
import {resolveDispatchStore} from './anchor-store.mjs';
import {DEFAULT_PLATFORM_REGISTRY} from '../runtime/platform-registry.mjs';
import {GIT_ALLOWED} from './git.mjs';
import {watchLocationLabel} from './status-line.mjs';
import {createShellContent} from './shell-content.mjs';
import {createLineParser} from '../runtime/role-observe.mjs';

const PAIR_TOOL = /^(?:mcp__arc-pair__|arc-pair\.)pair_(?:send|wait)$/;

async function hasArcSkill(handle, endOffset, normalize) {
  const found = Symbol();
  const parser=createLineParser(line=>{
    // Stop inside push() so the remaining records in this chunk are skipped too.
    if (normalize(line).some(e=>e.skill==='arc')) throw found;
  },{maxLineBytes:L.maxLineBytes});
  try {
    for (let offset=0; offset<endOffset;) {
      // The parser can retain slices of this buffer across reads.
      const buffer=Buffer.alloc(Math.min(65536,endOffset-offset));
      const {bytesRead}=await handle.read(buffer,0,buffer.length,offset);
      if (!bytesRead) break;
      offset+=bytesRead;
      parser.push(buffer.subarray(0,bytesRead));
    }
  } catch (error) {
    if (error===found) return true;
    if (!error?.code) throw error;
  }
  return false;
}

async function readTopLevelHistory(file, normalize) {
  const handle=await fsp.open(file,'r');
  try {
    // Keep the prefix boundary and replay window tied to the same size snapshot.
    const {size}=await handle.stat(), start=Math.max(0,size-L.historyBytes);
    const buffer=Buffer.alloc(size-start);
    const {bytesRead}=await handle.read(buffer,0,buffer.length,start);
    let chunk=buffer.subarray(0,bytesRead), parseStart=start;
    if (start>0) {
      const newline=chunk.indexOf(10);
      if (newline<0) return {lines:[],endOffset:start,arcInvoked:await hasArcSkill(handle,start,normalize)};
      parseStart+=newline+1;
      chunk=chunk.subarray(newline+1);
    }
    const consumed=chunk.lastIndexOf(10)+1;
    const lines=[], parser=createLineParser(line=>lines.push(line),{maxLineBytes:L.maxLineBytes});
    parser.push(chunk.subarray(0,consumed));
    return {lines,endOffset:parseStart+consumed,arcInvoked:parseStart>0 && await hasArcSkill(handle,parseStart,normalize)};
  } finally { await handle.close(); }
}

const fingerprint = stat => `${stat.mtimeMs}:${stat.size}:${stat.ino}:${stat.mode}`;

/** Read-only, timer-free merger. The caller owns scheduling and output. */
export function createWatcher({options, homes, scope: initialScope, git, now, registry = DEFAULT_PLATFORM_REGISTRY, modelSettings, dependencies = {}}) {
  const {readClaudeHead: claudeHead = readClaudeHead, readCodexMeta: codexMeta = readCodexMeta,
    lstat = fsp.lstat, maxKnown = L.maxKnown, createClaudeDiscovery: claudeDiscovery = createClaudeDiscovery,
    createDispatchIndex: dispatchIndex = createDispatchIndex, createPairIndex: makePairIndex = createPairIndex} = dependencies;
  const platforms = options.platforms ?? registry.byDisplayOrder().filter(d => d.capabilities.watch.state==='verified').map(d => d.id);
  const verbose = Boolean(options.verbose);
  const probe = Boolean(options.probe);
  const tailCount = options.tail ?? L.defaultTail;
  let scope = initialScope, closed = false, started = false;
  let lastDiscovery = -Infinity, lastRefresh = now(), capped = false;
  const followed = new Map(), pending = new Map(), ignored = new Map(), detached = new Map();
  const seenAtStart = new Map(), heads = new Map(), metas = new Map(), agentMetas = new Map(), childLists = new Map();
  const known = new Map(), latestCwds = new Map();
  const compressed = new Set(), missingDispatch = new Set();
  const rootsByCwd = new Map(), gitTopByCwd = new Map(), shellRoots = new Map();
  const nestedChecks = new Map(), nestedFailures = new Map();
  let lastNestedRefresh = -Infinity;
  let shellCursor = 0;
  // JSON output never shows line counts, so it reads no file contents.
  const shellContent = options.json ? undefined : createShellContent();
  let dispatch;
  let claude;
  let pairIndex, pairsFailed = false;
  const TRANSCRIPT_HANDLERS = new Map([
    ['codex', {
      lineCwd:codexLineCwd,createState:createCodexState,
      normalize:(line,state,home)=>normalizeCodexLine(line,state,{codexHome:home,userHome:homes.user}),
      shouldHold:origin=>origin==='codex_exec',
      async discover({platform,home,startup,out,rows}) {
        for (const item of await codexCandidates(platform,home,startup)) {
          if (item.platform != null && item.platform!==platform) continue;
          rememberStart({...item,platform},startup);
          if (item.compressed) {
            if (platforms.includes(platform) && !compressed.has(item.file)) debug(out,`compressed session skipped: ${path.basename(item.file)}`);
            compressed.add(item.file); continue;
          }
          if ([...followed.values()].some(row=>row.file===item.file)) continue;
          if (skipHead(item,startup)) continue;
          const meta=await cachedHead(metas,item,codexMeta);
          if (!meta) continue;
          const row={...item,id:meta.threadId,platform,origin:meta.originator,cwd:meta.cwd,version:meta.cliVersion,parentId:meta.parentId,depth:meta.depth,agent:{agentRole:meta.agentRole,nickname:meta.agentNickname}};
          rememberKnown(row);rows.push(row);
        }
      },
    }],
    ['claude', {
      lineCwd:claudeLineCwd,createState:createClaudeState,normalize:normalizeClaudeLine,
      shouldHold:()=>true,
      async discover({platform,home,startup,rows}) {
        claude ??= claudeDiscovery({claudeHome:home});
        const prefixes=startup || dispatch.list().some(ref=>ref.inScope) ? null : claudeDirPrefixes(scope);
        const mains=await claude.scan({prefixes,now:now(),startup:false});
        for (const item of mains) {
          if (item.platform != null && item.platform!==platform) continue;
          rememberStart(item,startup);
          const children=await childrenFor(item,startup);
          for (const child of children) rememberStart(child,startup);
          if (skipHead(item,startup)) continue;
          const head=await cachedHead(heads,item,claudeHead);
          if (!head) {
            const wait=pending.get(item.file) ?? {...item,until:now()+L.claudeCwdWaitMs,cwdWaiting:true};
            if (now()<wait.until) pending.set(item.file,wait); else {pending.delete(item.file);ignored.set(item.file,item.size);}
            continue;
          }
          pending.delete(item.file);
          const main={...item,id:head.sessionId,platform,origin:head.entrypoint,cwd:head.cwd,version:head.version};
          rememberKnown(main);
          if (!followed.has(main.id)) rows.push(main);
          for (const child of children) {
            if (skipHead(child,startup)) continue;
            const childHead=await cachedHead(heads,child,claudeHead);
            const row={...child,id:`agent-${child.agentId}`,platform,origin:head.entrypoint,cwd:childHead?.cwd??head.cwd,version:childHead?.version??head.version,parentId:main.id,agent:{agentType:child.meta?.agentType}};
            rememberKnown(row);rows.push(row);
          }
        }
      },
    }],
  ]);
  const tracked = new Set([...TRANSCRIPT_HANDLERS.keys()].filter(platform=>homes[platform]
    && (platforms.includes(platform) || registry.getPlatform(platform)?.capabilities.watch.state==='verified')));
  const stamp = () => new Date(now()).toISOString();
  const notice = text => ({v:1,ts:stamp(),observedAt:stamp(),source:'watch',label:'watch',kind:'notice',text});
  const debug = (out, text) => { if (verbose) out.push(notice(text)); };
  const sort = events => events.sort((a,b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0));
  const clean = event => {
    const e = {...event,kind:classifyMessageKind(event)};
    if (e.text !== undefined) e.text = MESSAGE_KINDS.includes(e.kind) ? sanitizeMessage(e.text) : sanitizeText(e.text);
    if (e.tool !== undefined) e.tool = sanitizeText(e.tool);
    if (e.skill !== undefined) e.skill = sanitizeText(e.skill);
    if (e.plugin !== undefined) e.plugin = sanitizeText(e.plugin);
    delete e.skillOnly;
    delete e.claim;
    if (e.paths) e.paths = e.paths.map(sanitizeText);
    if (e.lines) e.lines = e.lines.map(sanitizeMessage);
    return e;
  };
  const dispatchInScope = ref => ref.inScope && (ref.cwd ? inScope(scope,ref.cwd)
    : [...followed.values()].some(row=>!row.hidden && ref.sessionIds.includes(row.id) && cwdInScope(row.cwd)));
  function mapped(row) {
    const ref = dispatch.bySession(row.id);
    return ref && ref.inScope && (ref.cwd ? inScope(scope,ref.cwd) : cwdInScope(row.cwd)) ? ref : null;
  }
  const isTopLevel = row => !row.parentId && !dispatch.bySession(row.id);
  const followedDispatchRow = ref => [...followed.values()].find(row=>!row.hidden && ref.sessionIds.includes(row.id) && mapped(row)===ref);
  function dispatchPlatforms(ref, followedRow) {
    const target = ref.targetPlatform ?? followedRow?.platform
      ?? (ref.route==='native' ? ref.hostPlatform : undefined) ?? ref.childPlatform;
    const display = homes[target]!=null && TRANSCRIPT_HANDLERS.has(target) ? target : ref.hostPlatform;
    return {display,visible:display ? platforms.includes(display) : platforms.length>=2};
  }
  const selectedRoot = cwd => path.resolve(cwd)===scope.roots[0] || realPath(cwd)===scope.roots[0];
  function cwdInScope(cwd) {
    if (!cwd || !inScope(scope,cwd)) return false;
    return probe || scope.kind!=='repo' || selectedRoot(cwd) || nestedChecks.get(cwd)?.inside===true;
  }
  async function verifyCwd(cwd, out) {
    if (probe || scope.kind!=='repo' || !cwd || !inScope(scope,cwd) || selectedRoot(cwd) || nestedChecks.has(cwd)) return;
    if (now()-(nestedFailures.get(cwd)??-Infinity)<L.discoveryMs) return;
    let result;
    try { result=(await git(cwd,GIT_ALLOWED[0]))?.trim(); }
    catch { /* A failed check remains outside until the next discovery interval. */ }
    if (!result) {nestedFailures.set(cwd,now());return;}
    const top=realPath(result), inside=top===scope.roots[0];
    nestedFailures.delete(cwd);
    if (nestedChecks.size>=L.maxRepos) nestedChecks.delete(nestedChecks.keys().next().value);
    nestedChecks.set(cwd,{inside});
    // Reuse successful lookups for root/shell identity without caching failures here.
    if (gitTopByCwd.size>=L.maxRepos) gitTopByCwd.delete(gitTopByCwd.keys().next().value);
    gitTopByCwd.set(cwd,top);
    if (!inside && now()-lastNestedRefresh>=L.discoveryMs) {
      scope=await refreshScope(scope,git);
      lastRefresh=now();lastNestedRefresh=lastRefresh;
    }
  }
  const anyCwdInScope = row => cwdInScope(row.cwd) || cwdInScope(row.latestCwd);
  const parentOf = row => followed.get(row.parentId) ?? known.get(row.parentId);
  function rememberKnown(row) {
    const {id,platform,origin,parentId,agent,depth}=row;
    known.delete(id);
    known.set(id,{id,platform,origin,parentId,agent,depth});
    while (known.size>maxKnown) known.delete(known.keys().next().value);
  }
  function ancestry(row) {
    const seen=new Set([row.id]);
    let desktop=false;
    for (let steps=0; row.parentId && steps<maxKnown; steps++) {
      const parent=parentOf(row);
      if (!parent || seen.has(parent.id)) return {resolved:false,desktop};
      desktop ||= parent.origin==='Codex Desktop';
      seen.add(parent.id);
      row=parent;
    }
    return {resolved:!row.parentId,desktop};
  }
  function lineGate(row) {
    return Boolean(mapped(row)) || cwdInScope(row.cwd);
  }
  async function setCwd(row, cwd, out) {
    row.state.cwd=cwd;
    if (row.cwd===cwd) return;
    row.cwd=cwd;
    row.gitTop=await gitTop(cwd);
    row.root=await sessionRoot(cwd);
  }
  async function ensureShellRoot(row, out) {
    if (!row.hidden && row.gitTop && !shellRoots.has(row.gitTop) && shellRoots.size < L.maxRepos) {
      const state = {snapshot:null,pending:false,pendingSince:undefined,lastTriggerAt:-Infinity,
        lastScanAt:-Infinity,contents:new Map(),claims:new Map(),candidates:new Map(),failures:0,off:false};
      shellRoots.set(row.gitTop,state);
      await scanRoot(row.gitTop,state,out);
    }
  }
  function label(row, seen = new Set()) {
    if (seen.has(row.id)) return topLabel(row);
    seen.add(row.id);
    const ref = mapped(row);
    if (ref) return dispatchLabel(ref.rawRole, ref.dispatchId);
    const parent = parentOf(row);
    return parent ? childLabel(label(parent, seen), row.agent) : topLabel({platform:row.platform,origin:row.origin,sessionId:row.id});
  }
  function identity(row) {
    const ref = mapped(row), parent = parentOf(row);
    return {
      v:1, observedAt:stamp(), platform:row.platform,
      source:ref ? 'bridge' : parent ? 'subagent' : 'session',
      origin:row.origin, sessionId:row.id, label:label(row), cwd:row.cwd,
      ...(row.root ? {root:row.root} : {}),
      ...(row.parentId ? {parentId:row.parentId,depth:row.depth ?? (parent?.depth ?? 0)+1} : {}),
      ...(ref ? {dispatchId:ref.dispatchId, ...(ref.workflowId ? {workflowId:ref.workflowId} : {}), ...(ref.role ? {role:ref.role} : {})} : {}),
      ...(!ref && roleFromName(row.agent?.agentRole ?? row.agent?.agentType) ? {role:roleFromName(row.agent.agentRole ?? row.agent.agentType)} : {}),
    };
  }
  function sessionText(row) {
    const ref = mapped(row);
    return [row.id.slice(0,8),row.origin,row.version,row.cwd ? `cwd=${row.cwd}` : '',
      ...(ref ? ['dispatch',ref.dispatchId,ref.workflowId] : [])].filter(Boolean).join(' ');
  }
  async function normalize(row, lines, live = false, out = []) {
    const handler=TRANSCRIPT_HANDLERS.get(row.platform);
    const events = [];
    let sawInScope=false, firstSession;
    for (const line of lines) {
      const cwd=handler.lineCwd(line);
      if (cwd) await setCwd(row,cwd,out);
      await verifyCwd(row.cwd,out);
      if (row.gitTop===undefined && gitTopByCwd.has(row.cwd)) {
        row.gitTop=await gitTop(row.cwd);
        row.root=await sessionRoot(row.cwd);
      }
      const inside=lineGate(row), entering=row.inScopeNow===false && inside;
      if (entering) events.push(clean({...identity(row),ts:line.timestamp??stamp(),kind:'session',text:sessionText(row)}));
      if (!row.hidden && row.inScopeNow===true && !inside) debug(out,`session ${row.id.slice(0,8)} left scope: cwd=${row.cwd}`);
      row.inScopeNow=inside;
      const normalized=handler.normalize(line,row.state,homes[row.platform]);
      const claimKey=file=>{
        const absolute=path.resolve(row.cwd,file);
        return path.join(realPath(path.dirname(absolute)),path.basename(absolute));
      };
      const awaitsScan=async(shell,key)=>{
        try { return Boolean(shell.snapshot) && shell.snapshot.get(key)!==fingerprint(await lstat(key)); }
        catch { return false; }
      };
      const pendingEdits=row.state.pendingEdits ?? [];
      if (pendingEdits.length) row.active=true;
      // Unless claimed below, the edit may already be in the shell baseline.
      for (const edit of pendingEdits) edit.claim='check';
      if (inside) {
        await ensureShellRoot(row,out); sawInScope=true;
        const shell=shellRoots.get(row.gitTop);
        if (live && shell && !shell.off) {
          shell.pending=true; shell.pendingSince ??= now(); shell.lastTriggerAt=now();
          shell.candidates.set(row.id,{ts:now(),identity:identity(row)});
          // An edit can reach the disk, and a scan, before its result is logged.
          for (const edit of pendingEdits) {
            if (edit.path === undefined) continue;
            shell.claims.set(claimKey(edit.path),now());
            edit.claim='made';
          }
        }
      }
      for (const e of normalized) {
        if (e.skill==='arc' && isTopLevel(row)) row.arcInvoked=true;
        if (e.kind==='settings') {
          row.observedModel = e.model ?? row.observedModel;
          row.observedEffort = e.effort ?? row.observedEffort;
        }
        if (['turn_end','turn_failed'].includes(e.kind)) row.active = false;
        else if (MESSAGE_KINDS.includes(e.kind) || ['turn_start','reasoning','command','tool','tool_failed','file_change','file_create','file_delete','spawn','approval'].includes(e.kind)) row.active = true;
        if (!inside) continue;
        if (e.kind==='command' && e.skillOnly && !verbose) continue;
        const shell = shellRoots.get(row.gitTop);
        if (live && shell && !shell.off && e.claim!=='made' && ['file_change','file_create','file_delete'].includes(e.kind)) {
          for (const file of e.paths ?? []) {
            const key=claimKey(file);
            if (e.claim!=='check' || await awaitsScan(shell,key)) shell.claims.set(key,now());
          }
        }
        if (!isVisible(e.kind,verbose) || (e.kind === 'notice' && !verbose)) continue;
        if (!verbose && e.kind==='tool' && PAIR_TOOL.test(e.tool)) continue;
        // A message that held only a pair block leaves no line.
        if (MESSAGE_KINDS.includes(e.kind) && e.text?.includes('arc-pair-message') && !sanitizeMessage(e.text)) continue;
        firstSession ??= clean({...identity(row),ts:e.ts??stamp(),kind:'session',text:sessionText(row)});
        if (entering && e.kind==='session') continue;
        const event = {...identity(row),...e,ts:e.ts ?? stamp(),...(e.kind === 'session' ? {text:sessionText(row)} : {})};
        if (event.kind==='agent' && row.arcInvoked && isTopLevel(row)) event.role='orchestrator';
        if (event.kind==='agent' && event.role) {
          const role = 'arc_' + event.role;
          const fallback = event.role==='orchestrator' ? undefined : modelSettings;
          const composite = fallback?.composite?.[role];
          const matching = composite?.platform === event.platform ? composite : undefined;
          const standalone = fallback?.standalone?.[event.platform]?.[role];
          const headerModel = row.observedModel ?? matching?.model ?? standalone?.model;
          const headerEffort = row.observedEffort ?? matching?.effort ?? standalone?.effort;
          if (headerModel !== undefined) event.headerModel = headerModel;
          if (headerEffort !== undefined) event.headerEffort = headerEffort;
        }
        events.push(clean(event));
      }
    }
    return {events,sawInScope,firstSession};
  }
  function emit(row, events, out) {
    if (row.hidden) {
      row.held=[];
      return;
    }
    if (row.holdUntil !== undefined && !mapped(row) && now() < row.holdUntil) row.held.push(...events);
    else {
      // Held events receive the final identity only when released.
      out.push(...row.held.map(e=>{
        const atLine={...row,cwd:e.cwd,root:e.root};
        if (e.role==='orchestrator' && !isTopLevel(row)) {
          delete e.role; delete e.headerModel; delete e.headerEffort;
        }
        return clean({...e,...identity(atLine),...(e.kind==='session'?{text:sessionText(atLine)}:{})});
      }),...events);
      row.held=[]; delete row.holdUntil;
    }
  }
  async function scanDispatch() {
    return dispatch.scan({gitCommonDirs:scope.gitCommonDir ? [scope.gitCommonDir] : []});
  }
  function dispatchEvents(updates, startup, out) {
    for (const {ref,first} of updates) {
      if (!dispatchInScope(ref)) continue;
      if (startup && (tailCount === 0 || now()-Date.parse(ref.updatedAt) > L.historyWindowMs || !Number.isFinite(Date.parse(ref.updatedAt)))) continue;
      const followedRow = followedDispatchRow(ref);
      const {display,visible} = dispatchPlatforms(ref,followedRow);
      if (!visible) continue;
      const e = {v:1,ts:ref.updatedAt ?? stamp(),observedAt:stamp(),source:'dispatch',label:dispatchLabel(ref.rawRole,ref.dispatchId),kind:'dispatch',dispatchId:ref.dispatchId};
      for (const key of ['workflowId','role','state','reasons','route','hostPlatform']) if (ref[key] !== undefined && ref[key] !== null) e[key]=ref[key];
      if (display) e.platform=display;
      out.push(clean(e));
      if (first && !followedRow && !missingDispatch.has(ref.dispatchId)) {
        debug(out,`transcript not found for dispatch ${ref.dispatchId}`); missingDispatch.add(ref.dispatchId);
      }
    }
  }
  async function pairEvents(startup, out) {
    if (!pairIndex) return;
    try {
      const {events,notices} = await pairIndex.scan({now:now(),history:!startup || tailCount > 0,inScope:target=>inScope(scope,target),
        wants:record=>record.members.some(({platform})=>platforms.includes(platform))});
      for (const {text,verboseOnly} of notices) if (verboseOnly) debug(out,text); else out.push(notice(text));
      for (const {ts,record,message,pairEvent} of events) {
        const event = message ? pairMessageEvent(record,message,{verbose}) : pairStateEvent(record,pairEvent,ts);
        // State lines belong to the whole pair. A message belongs to the platform of its sender.
        if (!event.platform || platforms.includes(event.platform)) out.push(clean({observedAt:stamp(),...event}));
      }
    } catch (error) {
      if (!pairsFailed) debug(out,`pair records unreadable (${error.code ?? 'error'})`);
      pairsFailed = true;
    }
  }
  function eligible(row) {
    if (!tracked.has(row.platform) || row.origin === 'Codex Desktop') return false;
    if (row.parentId) {
      const chain=ancestry(row);
      if (chain.desktop) {ignored.set(row.file,row.size);return false;}
      return chain.resolved && anyCwdInScope(row);
    }
    if (probe) return anyCwdInScope(row);
    const ref = mapped(row);
    return Boolean(ref) || anyCwdInScope(row);
  }
  async function attach(row, startup, out) {
    if (probe) {
      followed.set(row.id,row);
      return;
    }
    const previous = detached.get(row.file) ?? (!startup && !pending.has(row.file) ? seenAtStart.get(row.file) : undefined);
    const handler=TRANSCRIPT_HANDLERS.get(row.platform);
    let history;
    try {
      if (previous) history={endOffset:previous.offset};
      else if (isTopLevel(row)) {
        const state=handler.createState();
        history=await readTopLevelHistory(row.file,line=>{
          state.cwd=handler.lineCwd(line) ?? state.cwd;
          return handler.normalize(line,state,homes[row.platform]);
        });
      } else history=await readTail(row.file);
    } catch (error) {
      if (!row.hidden) debug(out,`session file unreadable: ${row.id.slice(0,8)} (${error.code ?? 'error'})`);
      ignored.set(row.file,row.size); return;
    }
    row.headCwd=row.cwd;
    row.tail=createTail(row.file,{offset:previous?.offset ?? history.endOffset});
    row.state=handler.createState(); row.active=false; row.held=[]; row.lastActivity=row.mtimeMs;
    if (history.arcInvoked) row.arcInvoked=true;
    if (previous?.id===row.id && previous.arcInvoked && isTopLevel(row)) {
      row.arcInvoked=true; row.observedModel=previous.observedModel; row.observedEffort=previous.observedEffort;
    }
    row.cwd=undefined;
    await setCwd(row,previous?.cwd??row.headCwd,out);
    await verifyCwd(row.cwd,out);
    followed.set(row.id,row); pending.delete(row.file); detached.delete(row.file);
    if (!row.hidden && !startup && !previous && !row.parentId && !mapped(row) && handler.shouldHold(row.origin) && now()-row.mtimeMs<=L.holdCreatedWithinMs) row.holdUntil=now()+L.holdMs;
    const showHistory = startup ? tailCount > 0 && now()-row.mtimeMs<=L.historyWindowMs : !previous;
    const {events,firstSession}=await normalize(row,history.lines??[],false,out);
    if (!row.hidden && showHistory) {
      if (!events.some(e=>e.kind==='session')) {
        const initialSession=firstSession ?? (lineGate(row)
          ? clean({...identity(row),ts:stamp(),kind:'session',text:sessionText(row)}) : undefined);
        if (initialSession) events.unshift(initialSession);
      }
      emit(row,events,out);
    }
    if (row.inScopeNow===undefined) row.inScopeNow=lineGate(row);
    if (lineGate(row)) await ensureShellRoot(row,out);
    if (seenAtStart.has(row.file)) seenAtStart.get(row.file).cwd=row.cwd;
  }
  function detach(row) {
    followed.delete(row.id);
    detached.set(row.file,{file:row.file,platform:row.platform,offset:row.tail.offset,size:row.size,cwd:row.cwd,
      ...(row.arcInvoked ? {id:row.id,arcInvoked:true,observedModel:row.observedModel,observedEffort:row.observedEffort} : {}),
    });
  }
  async function gitTop(cwd) {
    if (!cwd) return undefined;
    if (scope.kind==='repo' && inScope(scope,cwd)) {
      // setCwd needs the same check before it can populate root/shell identity.
      await verifyCwd(cwd);
      if (selectedRoot(cwd)) return scope.roots[0];
      if (nestedFailures.has(cwd)) return undefined;
    }
    if (gitTopByCwd.has(cwd)) return gitTopByCwd.get(cwd);
    let top;
    try {
      const result = (await git(cwd,GIT_ALLOWED[0]))?.trim();
      if (result) top = realPath(result);
    }
    catch { /* Missing Git is equivalent to a non-repository session. */ }
    if (gitTopByCwd.size >= L.maxRepos) gitTopByCwd.delete(gitTopByCwd.keys().next().value);
    gitTopByCwd.set(cwd,top);
    return top;
  }
  async function sessionRoot(cwd) {
    if (!cwd) return undefined;
    try {
      const matches = (scope.roots ?? []).filter(root => inScope({kind:'dir',roots:[root]},cwd));
      if (matches.length) return matches.sort((a,b) => Math.max(path.resolve(b).length,realPath(b).length) - Math.max(path.resolve(a).length,realPath(a).length))[0];
      if (rootsByCwd.has(cwd)) return rootsByCwd.get(cwd);
      const root = await gitTop(cwd) || cwd;
      if (rootsByCwd.size >= L.maxRepos) rootsByCwd.delete(rootsByCwd.keys().next().value);
      rootsByCwd.set(cwd,root);
      return root;
    } catch { return cwd; }
  }
  function rememberStart(item, startup) {
    if (startup) seenAtStart.set(item.file,{...item,offset:item.size,cwd:item.latestCwd??item.cwd});
  }
  async function details(file) {
    try { const {size,mtimeMs} = await fsp.stat(file); return {size,mtimeMs}; }
    catch (error) { if (['ENOENT','ENOTDIR','EACCES'].includes(error.code)) return null; throw error; }
  }
  async function cachedHead(cache, item, read) {
    const cached = cache.get(item.file);
    if (cached && cached.size === item.size && cached.mtimeMs === item.mtimeMs) return cached.value;
    const value = await read(item.file);
    cache.set(item.file,{size:item.size,mtimeMs:item.mtimeMs,value});
    return value;
  }
  async function childrenFor(item, startup) {
    const dir = path.join(item.file.slice(0,-6),'subagents');
    const stat = await details(dir);
    if (!stat) { childLists.delete(item.file); return []; }
    let cached = childLists.get(item.file);
    if (!cached || cached.mtimeMs !== stat.mtimeMs) {
      let entries;
      try { entries = await fsp.readdir(dir,{withFileTypes:true}); }
      catch (error) { if (['ENOENT','ENOTDIR','EACCES'].includes(error.code)) return []; throw error; }
      cached = {mtimeMs:stat.mtimeMs,names:entries.filter(entry=>entry.isFile() && /^agent-.+\.jsonl$/.test(entry.name)).map(entry=>entry.name)};
      childLists.set(item.file,cached);
    }
    const children = [];
    for (const name of cached.names) {
      const file = path.join(dir,name), stat = await details(file);
      if (!stat) continue;
      const child = {file,...stat,agentId:name.slice(6,-6)};
      // Remember old child offsets without opening their transcript or metadata.
      if (!skipHead(item,startup) && !skipHead(child,startup)) {
        const metaFile = file.replace(/\.jsonl$/,'.meta.json'), metaStat = await details(metaFile);
        if (metaStat) child.meta = await cachedHead(agentMetas,{file:metaFile,...metaStat},async file=>parseClaudeAgentMeta(await readHead(file,{
          maxBytes:L.claudeHeadBytes,accept:obj=>parseClaudeAgentMeta(obj)!==null,
        })));
      }
      children.push(child);
    }
    return children;
  }
  function skipHead(item, startup) {
    return ignored.get(item.file) === item.size || (startup && now()-item.mtimeMs>L.attachWindowMs)
      || (!startup && !heads.has(item.file) && !metas.has(item.file)
        && seenAtStart.get(item.file)?.size === item.size && !pending.has(item.file)
        && ![...followed.values()].some(row=>row.file===item.file));
  }
  async function codexCandidates(platform, home, startup) {
    if (!startup) {
      const files = new Map((await listCodexRollouts({codexHome:home,now:now(),startup:false})).map(item=>[item.file,item]));
      for (const [file,item] of new Map([...seenAtStart,...detached])) {
        if (item.platform!==platform || files.has(file) || [...followed.values()].some(row=>row.file===file)) continue;
        const stat = await details(file);
        if (stat) files.set(file,{...item,...stat,file});
      }
      return [...files.values()];
    }
    // Non-startup discovery exposes old files too. Each call covers two days.
    const files = new Map();
    for (let back=0;back<=L.lookbackDays;back+=2) {
      const date = new Date(now());
      date.setDate(date.getDate()-back);
      for (const item of await listCodexRollouts({codexHome:home,now:date.getTime(),startup:false})) files.set(item.file,item);
    }
    return [...files.values()];
  }
  async function discover(startup, out) {
    const rows=[];
    const updates = probe ? [] : await scanDispatch();
    for (const file of pending.keys()) if (!await details(file)) pending.delete(file);
    for (const [platform, handler] of TRANSCRIPT_HANDLERS) {
      if (tracked.has(platform)) await handler.discover({platform,home:homes[platform],startup,out,rows});
    }
    rows.sort((a,b)=>b.mtimeMs-a.mtimeMs||a.file.localeCompare(b.file));
    let remaining=rows.filter(row=> {
      if (followed.has(row.id) || ignored.get(row.file)===row.size) return false;
      if (startup) return now()-row.mtimeMs<=L.attachWindowMs;
      const previous=detached.get(row.file) ?? seenAtStart.get(row.file);
      return !previous || row.size>previous.size || pending.has(row.file);
    });
    for (const row of remaining) {
      row.hidden=!platforms.includes(row.platform);
      const previous=detached.get(row.file) ?? seenAtStart.get(row.file);
      if (startup || !previous || row.size>previous.size) {
        const extract=TRANSCRIPT_HANDLERS.get(row.platform).lineCwd;
        row.latestCwd=await cachedHead(latestCwds,row,file=>readLatestCwd(file,extract));
      }
      rememberStart(row,startup);
      await verifyCwd(row.cwd,out);
      await verifyCwd(row.latestCwd,out);
    }
    let progress=true;
    while(progress) {
      progress=false;
      const next=[];
      for(const row of remaining) {
        if (!eligible(row)) {next.push(row);continue;}
        if (!probe && followed.size>=L.maxFollowed) {
          const peers=[...followed.values()].filter(followedRow=>followedRow.hidden===row.hidden);
          if (peers.length>=L.maxFollowed) {
            const oldest=peers.sort((a,b)=>a.mtimeMs-b.mtimeMs)[0];
            if (!row.hidden && !capped) {out.push(notice('following the newest 64 sessions; others are skipped'));capped=true;}
            if (oldest.mtimeMs>=row.mtimeMs || row.parentId===oldest.id) continue;
            detach(oldest);
          }
        }
        await attach(row,startup,out);progress=true;
      }
      remaining=next;
    }
    if (probe) return;
    for (const row of remaining) {
      const chain=ancestry(row);
      const missingParent=!chain.resolved;
      if (row.parentId && (!missingParent || chain.desktop)) pending.delete(row.file);
      if (row.parentId && row.origin!=='Codex Desktop' && missingParent && !chain.desktop) {
        const wait=pending.get(row.file) ?? {...row,until:now()+L.holdMs};
        if (now()>=wait.until) {
          pending.delete(row.file);ignored.set(row.file,row.size);
          if (!row.hidden) debug(out,`parent session not found for ${row.id}`);
        }
        else pending.set(row.file,wait);
      }
    }
    // Mapping may arrive after a session has already produced output.
    for (const row of followed.values()) {
      const ref=mapped(row);
      if (ref && row.dispatchId!==ref.dispatchId) {
        if (!row.hidden && row.emitted) out.push(notice(`session ${row.id.slice(0,8)} is dispatch ${ref.dispatchId} (${ref.role??'dispatch'})`));
        row.dispatchId=ref.dispatchId;
      }
      emit(row,[],out);
    }
    dispatchEvents(updates,startup,out);
    await pairEvents(startup,out);
    lastDiscovery=now();
  }
  async function poll(out) {
    for (const [id,row] of followed) {
      let result;
      try { result=await row.tail.poll(); }
      catch (error) {
        followed.delete(id);ignored.set(row.file,row.size);
        if (!row.hidden) debug(out,`session file unreadable: ${row.id.slice(0,8)} (${error.code??'error'})`);
        continue;
      }
      if (result.gone) {
        followed.delete(id);
        if (!row.hidden) debug(out,`session file removed: ${row.id.slice(0,8)}`);
        continue;
      }
      if (result.reset) {
        row.state=TRANSCRIPT_HANDLERS.get(row.platform).createState();row.active=false;
        await setCwd(row,row.headCwd,out);row.inScopeNow=lineGate(row);
        if (!row.hidden) debug(out,`session restarted from the beginning: ${row.id.slice(0,8)}`);
      }
      if (!row.hidden && result.overflowed && !row.overflowed) debug(out,`line over 4 MiB skipped in ${row.id.slice(0,8)}`);
      row.overflowed=result.overflowed;
      row.size=row.tail.offset;
      const {events,sawInScope}=await normalize(row,result.lines,true,out);
      if (sawInScope) row.lastActivity=now();
      emit(row,events,out);
      if (now()-row.lastActivity>=L.idleDetachMs && !row.held.length) {
        detach(row);
        if (!row.hidden) debug(out,`detached idle session ${row.id.slice(0,8)}`);
      }
    }
  }
  async function scanRoot(top, state, out) {
    const scanStart = now();
    for (const [file,ts] of state.claims) if (scanStart - ts > L.shellClaimTtlMs) state.claims.delete(file);
    const disable = reason => {
      state.off=true;
      shellContent?.release(state.contents);
      out.push(notice(`shell change detection off for ${top}: ${reason}`));
    };
    const listing = await git(top,GIT_ALLOWED[3]);
    if (listing === null) {
      state.failures++;
      if (state.failures >= L.shellScanFailureMax) disable(`git ls-files failed ${L.shellScanFailureMax} times`);
    } else {
      state.failures=0;
      const files=listing.split('\0').filter(Boolean);
      if (files.length > L.shellScanMaxFiles) disable(`more than ${L.shellScanMaxFiles} files`);
      else {
        const previous=state.snapshot, snapshot=new Map(), stats=new Map();
        const paths=[...new Set([...files.map(file=>path.join(top,file)),...(previous?.keys() ?? [])])];
        for (let i=0;i<paths.length;i+=L.shellLstatBatch) {
          await Promise.all(paths.slice(i,i+L.shellLstatBatch).map(async file=>{
            try {
              const stat=await lstat(file);
              if (!stat.isDirectory()) { snapshot.set(file,fingerprint(stat)); stats.set(file,stat); }
            } catch (error) {
              if (!['ENOENT','ENOTDIR'].includes(error.code) && previous?.has(file)) snapshot.set(file,previous.get(file));
            }
          }));
        }
        const changes={file_create:[],file_change:[],file_delete:[]};
        if (previous) {
          for (const file of paths) {
            let kind;
            if (!previous.has(file) && snapshot.has(file)) kind='file_create';
            else if (previous.has(file) && !snapshot.has(file)) kind='file_delete';
            else if (previous.get(file) !== snapshot.get(file)) kind='file_change';
            if (!kind) continue;
            const claim=state.claims.get(file);
            if (claim !== undefined && claim <= scanStart) { state.claims.delete(file); continue; }
            changes[kind].push(file);
          }
        }
        const kinds=new Map(['file_create','file_change'].flatMap(kind=>changes[kind].map(file=>[file,kind])));
        for (const file of state.contents.keys()) if (!snapshot.has(file)) shellContent.drop(state.contents,file);
        const counts=await shellContent?.refresh(top,state.contents,stats,kinds);
        state.snapshot=snapshot;
        const changed=Object.entries(changes).filter(([,files])=>files.length);
        if (changed.length) {
          const candidate=[...state.candidates].filter(([id,value])=>followed.has(id) && value?.identity).sort((a,b)=>b[1].ts-a[1].ts)[0];
          if (candidate) {
            const events=changed.map(([kind,files])=>{
              const paths=files.sort();
              return clean({...candidate[1].identity,observedAt:stamp(),ts:stamp(),kind,paths,inferred:true,
                ...(paths.some(file=>counts?.has(file)) ? {counts:paths.map(file=>counts.get(file) ?? null)} : {})});
            });
            emit(followed.get(candidate[0]),events,out);
          }
        }
      }
    }
    state.lastScanAt=now();
    state.pending=false; state.pendingSince=undefined; state.candidates.clear();
  }
  async function scanShell(out) {
    const roots=[...shellRoots];
    let scans=0;
    for (let visited=0;visited<roots.length && scans<L.shellScansPerTick;visited++) {
      const [top,state]=roots[shellCursor % roots.length];
      shellCursor=(shellCursor+1) % roots.length;
      if (!state.pending || state.off || now()-state.lastScanAt<L.shellScanMinIntervalMs
        || (now()-state.lastTriggerAt<L.shellScanDelayMs && now()-state.pendingSince<L.shellScanMinIntervalMs)) continue;
      await scanRoot(top,state,out);scans++;
    }
  }
  function markEmitted(events) {
    for (const e of events) if (e.sessionId && followed.has(e.sessionId)) followed.get(e.sessionId).emitted=true;
    return events.map(clean);
  }
  return {
    async start() {
      if (started||closed) return [];
      started=true;
      if (probe) {
        await discover(true,[]);
        return [];
      }
      const store = await resolveDispatchStore({homes, registry});
      // Keep observing the legacy path even when its first lease arrives after startup.
      const storeDir = store.kind === 'none' && homes.codex && registry.isPlatformId('codex')
        ? path.join(homes.codex, 'arc-role-dispatch') : store.dir;
      dispatch = dispatchIndex({storeDir});
      if (homes.user) pairIndex = makePairIndex({userHome:homes.user});
      const description=`scope ${scope.roots[0]}`+(scope.kind==='repo'?` (${scope.roots.length} worktrees)`:'');
      const out=[];
      if (store.kind === 'ambiguous') out.push(notice('dispatch store ambiguous'));
      await discover(true,out);
      const ordered=sort(out.filter(e=>e.source!=='watch'));
      const history=ordered.slice(-tailCount || Infinity);
      const diagnostics=out.filter(e=>e.source==='watch');
      const brief = {
        scope:scope.display ?? watchLocationLabel({dir:scope.roots[0],home:homes.user}),
        ...(scope.branch ? {branch:scope.branch} : {}),
        platforms:registry.byDisplayOrder().filter(({id}) => platforms.includes(id)).map(({id}) => id),
      };
      const header = notice(`arc watch: ${description} · ${platforms.map(name => name.toUpperCase()).join('+')} · Ctrl-C to stop`);
      return markEmitted([{...header,brief},...diagnostics,...(tailCount?history:[]),{...notice('live'),startup:'live'}]);
    },
    async tick() {
      if (!started||closed||probe) return [];
      const out=[];
      if (now()-lastRefresh>=L.worktreeRefreshMs) {scope=await refreshScope(scope,git);lastRefresh=now();}
      if (now()-lastDiscovery>=L.discoveryMs||pending.size||[...followed.values()].some(row=>row.holdUntil!==undefined)) await discover(false,out);
      await poll(out);
      await scanShell(out);
      return markEmitted(sort(out));
    },
    listActivity() {
      return [...followed.values()].filter(row=>!row.hidden).map(row=>({
        platform:row.platform,mtimeMs:row.mtimeMs,cwd:row.latestCwd ?? row.cwd,main:!row.parentId,
      }));
    },
    busy() {return [...followed.values()].some(row=>!row.hidden && row.active && (row.inScopeNow || mapped(row)) && now()-row.lastActivity<=L.spinnerIdleMs);},
    async close() {
      closed=true;followed.clear();pending.clear();
      shellContent?.close();
      for (const state of shellRoots.values()) shellContent?.release(state.contents);
    },
  };
}
