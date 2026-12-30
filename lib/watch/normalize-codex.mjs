import path from 'node:path';
import {WATCH_LIMITS} from './model.mjs';
import {arcMcpCallText} from './normalize-claude.mjs';
import {contentCounts, diffCounts} from './line-counts.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string';
const strings = values => values.filter(string);
const optional = fields => Object.fromEntries(Object.entries(fields).filter(([,value]) => value !== undefined));

export function createCodexState() {
  return {announced:new Set(), hostRoots:[], cwd:undefined};
}

export function codexLineCwd(obj) {
  if (!object(obj) || !object(obj.payload)) return undefined;
  const p = obj.payload;
  let cwd;
  if (obj.type === 'session_meta' || obj.type === 'turn_context') cwd = p.cwd;
  else if (obj.type === 'event_msg' && p.type === 'thread_settings_applied' && object(p.thread_settings)) cwd = p.thread_settings.cwd;
  return string(cwd) && cwd ? cwd : undefined;
}

export function parseCodexMeta(obj) {
  try {
    if (obj?.type !== 'session_meta' || !object(obj.payload)) return null;
    const p = obj.payload;
    if (![p.id, p.originator, p.cwd].every(string)) return null;
    const spawn = p.source?.subagent?.thread_spawn;
    const fields = {threadId:p.id, originator:p.originator, cwd:p.cwd};
    for (const [key, value] of Object.entries({
      cliVersion:p.cli_version, timestamp:p.timestamp,
      parentId:p.parent_thread_id ?? spawn?.parent_thread_id,
      agentRole:p.agent_role ?? spawn?.agent_role,
      agentNickname:p.agent_nickname ?? spawn?.agent_nickname,
      agentPath:p.agent_path ?? spawn?.agent_path,
    })) if (string(value)) fields[key] = value;
    const depth = p.depth ?? spawn?.depth;
    if (Number.isFinite(depth)) fields.depth = depth;
    return fields;
  } catch { return null; }
}

function commandText(command) {
  if (string(command)) return command;
  if (!Array.isArray(command)) return undefined;
  if (command.length === 3 && command[1] === '-lc' && string(command[2])) return command[2];
  return strings(command).join(' ');
}

function changePaths(changes) {
  const paths = [];
  if (Array.isArray(changes)) {
    for (const change of changes) paths.push(change?.path, change?.file);
  } else if (object(changes)) {
    for (const [path, change] of Object.entries(changes)) paths.push(path, change?.move_path);
  }
  return [...new Set(strings(paths))];
}

const isAdd = change => object(change) && (change.type === 'add' || change.kind?.type === 'add' || Object.hasOwn(change,'add'));
const isDelete = change => object(change) && (change.type === 'delete' || change.kind?.type === 'delete' || Object.hasOwn(change,'delete'));

// Return the paths with a parallel counts list when any count is known.
function countedPaths(changes) {
  const byPath = Object.create(null);
  const entries = Array.isArray(changes) ? changes.map(change => [change?.path ?? change?.file,change])
    : object(changes) ? Object.entries(changes) : [];
  for (const [path, change] of entries) {
    const counts = !object(change) || isDelete(change) ? undefined
      : isAdd(change) ? contentCounts(change.content ?? change.add?.content)
      : diffCounts(change.unified_diff ?? change.update?.unified_diff);
    // Repeated changes to one path are not a single change.
    byPath[path] = path in byPath ? undefined : counts;
  }
  return paths => {
    const counts = paths.map(path => byPath[path] ?? null);
    return {paths, ...(counts.some(Boolean) ? {counts} : {})};
  };
}

function splitChangePaths(changes) {
  const added = [], changed = [], deleted = [];
  const group = change => isAdd(change) ? added : isDelete(change) ? deleted : changed;
  if (Array.isArray(changes)) {
    for (const change of changes) {
      group(change).push(change?.path, change?.file);
      changed.push(change?.move_path);
    }
  } else if (object(changes)) {
    for (const [path, change] of Object.entries(changes)) {
      group(change).push(path);
      changed.push(change?.move_path);
    }
  }
  const unique = paths => [...new Set(strings(paths))];
  return {added:unique(added),changed:unique(changed),deleted:unique(deleted)};
}

const under = (file, root) => file === root || file.startsWith(root + path.sep);

function hostSkillRoots(body, userHome) {
  const roots = [];
  for (const line of body.split('\n')) {
    const match = /^\s*`?r\d+`?\s*=\s*`?([^`]+?)`?\s*$/.exec(line);
    if (!match) continue;
    let root = match[1];
    if (root === '~' || root.startsWith('~/')) {
      if (!string(userHome) || !userHome) continue;
      root = path.join(userHome, root.slice(2));
    }
    if (!path.isAbsolute(root)) continue;
    roots.push(root);
    if (roots.length >= WATCH_LIMITS.toolCacheMax) break;
  }
  return roots;
}

function commandSkills(item, state, codexHome) {
  const cache = string(codexHome) && codexHome ? path.join(codexHome,'plugins','cache') : undefined;
  const roots = [...state.hostRoots];
  if (cache) roots.push(path.join(codexHome,'skills'), cache);
  return item.parsed_cmd.map(parsed => {
    if (parsed?.type !== 'read' || !string(parsed.path)) return undefined;
    const cwd = item.cwd ?? state.cwd;
    if (!path.isAbsolute(parsed.path) && (!string(cwd) || !cwd)) return undefined;
    const file = path.isAbsolute(parsed.path) ? path.resolve(parsed.path) : path.resolve(cwd, parsed.path);
    if (path.basename(file) !== 'SKILL.md' || !roots.some(root => under(file, root))) return undefined;
    const name = path.basename(path.dirname(file));
    if (cache && under(file,cache)) {
      const [marketplace,plugin,...rest] = path.relative(cache,file).split(path.sep);
      if (marketplace && plugin && rest.length) return {skill:`${plugin}:${name}`,plugin:`${plugin}@${marketplace}`};
    }
    return {skill:name};
  });
}

/** Normalize one parsed rollout line; optional transcript state, no I/O. */
export function normalizeCodexLine(obj, state, {codexHome, userHome} = {}) {
  try {
    if (!object(obj)) return [];
    const hasState = object(state);
    const emit = (kind, fields={}) => [optional({ts:string(obj.timestamp) ? obj.timestamp : undefined, kind, ...fields})];
    const text = value => string(value) ? value : undefined;
    if (obj.type === 'session_meta') return parseCodexMeta(obj) ? emit('session') : [];
    const p = obj.payload;
    if (!object(p)) return [];
    if (obj.type === 'world_state') {
      if (hasState && string(p.state?.host_skills?.body)) state.hostRoots = hostSkillRoots(p.state.host_skills.body,userHome);
      return [];
    }
    if (obj.type === 'response_item') {
      if (!['function_call','custom_tool_call'].includes(p.type) || !string(p.name) || !p.name.includes('spawn_agent')) return [];
      let args;
      try { args = JSON.parse(p.arguments); } catch { /* Unparseable calls still identify the tool. */ }
      const agent = text(args?.agent_type) ?? '';
      const task = text(args?.task_name);
      return emit('spawn', {tool:p.name, text:agent && task ? `${agent}: ${task}` : agent});
    }
    if (obj.type !== 'event_msg') return [];
    switch (p.type) {
      case 'thread_settings_applied': {
        const settings = p.thread_settings;
        return emit('settings', {model:text(settings?.model), effort:text(settings?.reasoning_effort), approval:text(settings?.approval_policy)});
      }
      case 'task_started':
        if (hasState) state.announced.clear();
        return emit('turn_start');
      case 'task_complete': return p.error ? emit('turn_failed', {text:text(p.error.message)}) : emit('turn_end');
      case 'turn_aborted': return emit('turn_end', {text:`aborted: ${text(p.reason) ?? ''}`});
      case 'exec_approval_request': return emit('approval', {text:commandText(p.command)});
      case 'apply_patch_approval_request': return emit('approval', {paths:changePaths(p.changes)});
      case 'error': return emit('error', {text:text(p.message)});
      case 'item_completed': break;
      default: return [];
    }
    const item = p.item;
    if (!object(item) || !string(item.type)) return [];
    switch (item.type) {
      case 'UserMessage':
      case 'AgentMessage':
        return emit(item.type === 'UserMessage' ? 'user' : 'agent', {text:Array.isArray(item.content) ? strings(item.content.map(part => part?.text)).join('') : ''});
      case 'Reasoning': {
        const summary = Array.isArray(item.summary_text) ? strings(item.summary_text).join('') : '';
        return summary ? emit('reasoning', {text:summary}) : [];
      }
      case 'CommandExecution': {
        const fields = {text:commandText(item.command), exitCode:Number.isFinite(item.exit_code) ? item.exit_code : undefined};
        if (!hasState || !Array.isArray(item.parsed_cmd) || (Number.isFinite(item.exit_code) && item.exit_code !== 0)) return emit('command', fields);
        const skills = commandSkills(item,state,codexHome);
        const events = [];
        for (const skill of skills) {
          if (!skill || state.announced.has(skill.skill)) continue;
          events.push(...emit('tool', {tool:'read',...skill}));
          state.announced.add(skill.skill);
          if (state.announced.size > WATCH_LIMITS.toolCacheMax) state.announced.delete(state.announced.values().next().value);
        }
        if (skills.length && skills.every(Boolean)) fields.skillOnly = true;
        return [...events,...emit('command',fields)];
      }
      case 'FileChange':
      case 'PatchApply': {
        const {added,changed,deleted} = splitChangePaths(item.changes);
        const counted = countedPaths(item.changes);
        if (!added.length && !deleted.length) return emit('file_change', counted(changePaths(item.changes)));
        return [
          ...(added.length ? emit('file_create', counted(added)) : []),
          ...(changed.length ? emit('file_change', counted(changed)) : []),
          ...(deleted.length ? emit('file_delete', {paths:deleted}) : []),
        ];
      }
      case 'McpToolCall': {
        if (item.server === 'arc' && string(item.tool) && item.tool.startsWith('arc_')) {
          let args = item.arguments;
          if (string(args)) {
            try { args = JSON.parse(args); } catch { args = undefined; }
          }
          return emit('tool', {tool:'arc', text:arcMcpCallText(item.tool, args).slice('arc '.length)});
        }
        return emit('tool', {tool:strings([item.server,item.tool]).join('.'),plugin:text(item.pluginId)});
      }
      case 'Extension':
        return item.kind === 'web.search' ? emit('tool', {tool:'web.search', text:text(item.query)}) : emit('other', {text:`Extension:${text(item.kind) ?? ''}`});
      default: return emit('other', {text:item.type});
    }
  } catch { return []; }
}
