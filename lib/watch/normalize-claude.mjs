import path from 'node:path';
import {WATCH_LIMITS} from './model.mjs';
import {clipCodePoints, sanitizeText} from './policy.mjs';
import {contentCounts, patchCounts, replacementCounts} from './line-counts.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = value => typeof value === 'string';
const identifier = value => string(value) && /^[A-Za-z0-9._:-]{1,64}$/.test(value);

function arcBatchText({steps}) {
  const known = (Array.isArray(steps) ? steps : []).filter(step => object(step) && identifier(step.tool) && step.tool.startsWith('arc_'));
  const names = known.map(({tool,input}) => {
    const detail = {arc_prepare:input?.operation,arc_observe:input?.event}[tool];
    return tool.slice('arc_'.length) + (identifier(detail) ? ` ${detail}` : '');
  });
  const task = known.map(step => step.input?.taskId).find(identifier);
  return ['arc_batch',names.join(' → ')].filter(Boolean).join(' ') + (task ? ` · ${task}` : '');
}

export function arcMcpCallText(toolName, args) {
  if (!string(toolName) || !toolName.startsWith('arc_')) return null;
  const command = toolName.slice('arc_'.length)
    .replace(/^handoff_record_(?=write$|save_revision$)/, 'handoff_record ')
    .replaceAll('_', '-');
  const params = object(args) ? args : {};
  if (toolName === 'arc_batch') return clipCodePoints(sanitizeText(arcBatchText(params)), 200).text;
  const input = object(params.input) ? params.input : {};
  const identifiers = [
    ['platform',params.platform], ['workflow',params.workflow], ['slug',params.slug],
    ['role',input.role], ['task',input.taskId], ['request',input.requestId],
    ['dispatch',input.dispatchId], ['event',input.event], ['name',input.name],
    ['revision',input.expectedRevision],
  ];
  let text = `arc ${command}`;
  for (const [key,value] of identifiers) {
    if (Number.isInteger(value) || identifier(value)) {
      text += ` · ${key} ${value}`;
    }
  }
  // sanitizeText applies maskSecrets before the final clipping step.
  return clipCodePoints(sanitizeText(text), 200).text;
}

function bridgeShellText({command, argv}) {
  if (string(command)) return command;
  return Array.isArray(argv) && argv.every(string) ? argv.join(' ') : '';
}

export function createClaudeState() {
  return {modelSeen:false, effortSeen:undefined, tools:new Map(), skills:new Map(), pendingCommand:null, writes:new Map(), pendingEdits:[], deletes:new Map(), cwd:undefined};
}

export function claudeLineCwd(obj) {
  return object(obj) && string(obj.cwd) && obj.cwd ? obj.cwd : undefined;
}

export function parseClaudeHead(obj) {
  try {
    if (!object(obj) || !string(obj.cwd) || !string(obj.sessionId)) return null;
    const head = {sessionId:obj.sessionId, cwd:obj.cwd};
    for (const key of ['entrypoint','version']) if (string(obj[key])) head[key] = obj[key];
    return head;
  } catch { return null; }
}

export function parseClaudeAgentMeta(obj) {
  try {
    if (!object(obj)) return null;
    const meta = {};
    for (const key of ['agentType','description']) if (string(obj[key])) meta[key] = obj[key];
    return Object.keys(meta).length ? meta : null;
  } catch { return null; }
}

function contentText(content) {
  return string(content) ? content : Array.isArray(content)
    ? content.filter(block => block?.type === 'text' && string(block.text)).map(block => block.text).join('') : '';
}

function userText(content) {
  return contentText(content).replace(/<(system-reminder|command-[\w-]+|local-command-[\w-]+|task-notification|bash-input|bash-stdout|bash-stderr)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '');
}

function skillFields(skill) {
  const idx = skill.indexOf(':');
  return {skill, ...(idx > 0 ? {plugin:skill.slice(0,idx)} : {})};
}

const isArcSkillPath = file => string(file) &&
  (file === 'skills/arc/SKILL.md' || file.endsWith('/skills/arc/SKILL.md'));

function readsArcSkill(words) {
  const [name,...args] = words;
  if (name === 'sed') {
    if (args[0] !== '-n') return false;
    const [script,...files] = args.slice(args[1] === '-e' ? 2 : 1);
    return script !== undefined && !script.startsWith('-') &&
      files.every(file => !file.startsWith('-')) && files.some(isArcSkillPath);
  }
  if (name !== 'cat' && name !== 'head') return false;
  let options = true;
  for (let i=0;i<args.length;i++) {
    const arg = args[i];
    if (options && arg === '--') { options = false; continue; }
    if (options && name === 'head' && ['-n','-c','--lines','--bytes'].includes(arg)) { i++; continue; }
    if (!(options && arg.startsWith('-')) && isArcSkillPath(arg)) return true;
  }
  return false;
}

// Inspect simple command segments without expanding or executing shell syntax.
// Stop at a heredoc or unsupported syntax rather than scanning it for commands.
function bashReadsArcSkill(command) {
  if (!string(command) || !command.includes('skills/arc/SKILL.md')) return false;
  const tokens = /[ \t]+|#[^\r\n]*|(&&|\|\||[;|\r\n])|([0-9]*[<>]&|&>|<<|>>?|<)|((?:'[^']*'|"(?:\\[\s\S]|[^"\\`$]|\$(?![({]))*"|\\[^\r\n]|[^ \t\r\n'"\\;|&<>()`$]|\$(?![({]))+)|([\s\S])/g;
  let words = [], redirect = false;
  for (const [,separator,operator,word,unsupported] of command.matchAll(tokens)) {
    if (unsupported) return false;
    if (operator === '<<') return readsArcSkill(words);
    if (separator) {
      if (readsArcSkill(words)) return true;
      words = []; redirect = false;
    } else if (operator) {
      redirect = true;
    } else if (word !== undefined) {
      if (!redirect) {
        words.push(word.replace(/'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"|\\([^\r\n])/g,
          (_,single,double,escaped) => single ?? (double === undefined ? escaped : double.replace(/\\(["\\$`])/g,'$1'))));
      }
      redirect = false;
    }
  }
  return readsArcSkill(words);
}

// Parse only literal shell words. Expansions, pipelines and other shell syntax
// stay command events because their deletion targets cannot be inferred safely.
function literalCommands(command) {
  if (!string(command) || /[\r\n]/.test(command)) return null;
  const commands = [[]];
  let word = '', started = false, quote = '';
  const flush = () => {
    if (started) commands.at(-1).push(word);
    word = ''; started = false;
  };
  for (let i=0;i<command.length;i++) {
    const c = command[i];
    if (quote === "'") {
      if (c === quote) quote = ''; else word += c;
    } else if (quote === '"') {
      if (c === quote) quote = '';
      else if (c === '$' || c === '`') return null;
      else if (c === '\\' && /["\\$`]/.test(command[i+1] ?? '')) word += command[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c; started = true;
    } else if (c === '\\') {
      if (++i >= command.length) return null;
      word += command[i]; started = true;
    } else if (/[ \t]/.test(c)) flush();
    else if (c === '&' && command[i+1] === '&') {
      flush(); commands.push([]); i++;
    } else if (/[;|&<>$`*?\[\]{}()]/.test(c) || (!started && (c === '~' || c === '#'))) return null;
    else { word += c; started = true; }
  }
  if (quote) return null;
  flush();
  return commands.every(words => words.length) ? commands : null;
}

function deletionPaths(command, cwd) {
  const commands = literalCommands(command);
  if (!commands || commands.length > 2) return [];
  let base = string(cwd) && path.isAbsolute(cwd) ? cwd : undefined;
  if (commands.length === 2) {
    const [name,...args] = commands.shift();
    if (args[0] === '--') args.shift();
    if (name !== 'cd' || args.length !== 1 || !args[0] || args[0].startsWith('-')) return [];
    if (!path.isAbsolute(args[0]) && !base) return [];
    base = path.resolve(base ?? '/',args[0]);
  }
  const [name,...args] = commands[0];
  if (!['rm','/bin/rm','/usr/bin/rm'].includes(name)) return [];
  const paths = [];
  let options = true;
  for (const arg of args) {
    if (options && arg === '--') { options = false; continue; }
    if (options && arg.startsWith('-') && arg !== '-') {
      if (!/^-[fRrvd]+$/.test(arg) && !['--force','--recursive','--verbose','--dir'].includes(arg)) return [];
      continue;
    }
    if (!arg) return [];
    paths.push(base ? path.resolve(base,arg) : arg);
  }
  return [...new Set(paths)];
}

function editCounts(name, input) {
  // Several edits may touch the same line, so only a single one can be counted.
  const edit = name === 'Edit' ? input : name === 'MultiEdit' && input.edits?.length === 1 ? input.edits[0] : undefined;
  // The number of replacements made by replace_all is not in the input.
  return object(edit) && !edit.replace_all ? replacementCounts(edit.old_string,edit.new_string) : undefined;
}

// Without toolUseResult only the fixed result wording tells a creation apart.
function writtenEvent(entry, result, resultText) {
  const {name, path, claim} = entry;
  const create = name === 'Write' && (object(result) ? result.type === 'create' : resultText.startsWith('File created successfully at:'));
  const counts = name === 'NotebookEdit' ? undefined
    : create ? (string(result?.content) ? contentCounts(result.content) : entry.counts)
    : patchCounts(result?.structuredPatch) ?? (name === 'Write' ? undefined : entry.counts);
  return [create ? 'file_create' : 'file_change', {
    paths:[string(result?.filePath) ? result.filePath : path].filter(string),
    ...(counts ? {counts:[counts]} : {}),
    ...(claim ? {claim} : {}),
  }];
}

/**
 * State contains bounded tool-name, skill, pending-write and pending-deletion caches.
 * pendingEdits lists the edits requested by the last line; their events follow with the result.
 */
export function normalizeClaudeLine(obj, state) {
  try {
    if (!object(obj) || !object(state) || !(state.tools instanceof Map)) return [];
    state.pendingEdits = [];
    if (obj.type === 'api-request') {
      const config = object(obj.params) ? obj.params.output_config : undefined;
      const effort = object(config) ? config.effort : undefined;
      if (!string(effort) || !effort || effort === state.effortSeen) return [];
      state.effortSeen = effort;
      return [{kind:'settings',effort,...(string(obj.timestamp) ? {ts:obj.timestamp} : {})}];
    }
    if (!['user','assistant'].includes(obj.type)) return [];
    if (!(state.skills instanceof Map)) state.skills = new Map();
    if (!(state.writes instanceof Map)) state.writes = new Map();
    if (!(state.deletes instanceof Map)) state.deletes = new Map();
    const pendingCommand = state.pendingCommand;
    state.pendingCommand = null;
    if (!object(obj.message)) return [];
    const events = [];
    const emit = (kind, fields={}) => {
      const event = {kind, ...fields};
      if (string(obj.timestamp)) event.ts = obj.timestamp;
      events.push(event);
    };
    const message = obj.message;
    const blocks = Array.isArray(message.content) ? message.content : [];
    if (obj.type === 'user') {
      const rawText = contentText(message.content);
      const command = /<command-name>([^<]*)<\/command-name>/.exec(rawText);
      if (pendingCommand && obj.isMeta === true && rawText.startsWith('Base directory for this skill:')) {
        emit('tool', {tool:pendingCommand.name, ...skillFields(pendingCommand.name.replace(/^\//,'')),
          ...(pendingCommand.args.trim() ? {text:pendingCommand.args} : {})});
      } else if (command) {
        state.pendingCommand = {name:command[1], args:/<command-args>([\s\S]*?)<\/command-args>/.exec(rawText)?.[1] ?? ''};
      }
      if (obj.isCompactSummary === true) {
        const text = string(message.content) ? message.content : blocks
          .filter(block => block?.type === 'text' && string(block.text)).map(block => block.text).join('');
        emit('notice', {text:`compact summary (${text.length} chars)`});
        return events;
      }
      // Results never contribute text, even when the line also has toolUseResult.
      const shared = blocks.filter(block => block?.type === 'tool_result').length > 1;
      for (const block of blocks) {
        if (block?.type !== 'tool_result') continue;
        const id = block.tool_use_id, pending = state.writes.get(id);
        state.writes.delete(id);
        const deleted = state.deletes.get(id);
        state.deletes.delete(id);
        if (block.is_error === true) {
          const tool = state.tools.get(id);
          emit('tool_failed', string(tool) ? {tool, ...state.skills.get(id)} : {});
        } else if (deleted && obj.toolUseResult?.interrupted !== true && !obj.toolUseResult?.backgroundTaskId) {
          emit('file_delete', {paths:deleted});
        } else if (pending) {
          // One toolUseResult cannot describe the lines of several results.
          const result = shared && object(obj.toolUseResult) ? {type:obj.toolUseResult.type} : obj.toolUseResult;
          emit(...writtenEvent(pending,result,contentText(block.content)));
        }
      }
      if (!obj.isMeta && !Object.hasOwn(obj, 'toolUseResult')) {
        const text = userText(message.content);
        if (/^\[Request interrupted by user(?: for tool use)?\]$/.test(text.trim())) emit('turn_end', {text:'interrupted by user'});
        else if (text.trim()) emit('user', {text});
      }
      return events;
    }
    if (!state.modelSeen && string(message.model) && message.model) {
      state.modelSeen = true;
      emit('settings', {model:message.model});
    }
    let turnEnded = false;
    for (const block of blocks) {
      if (!object(block)) continue;
      if (block.type === 'text' && string(block.text)) emit('agent', {text:block.text});
      else if (block.type === 'thinking' && string(block.thinking) && block.thinking) emit('reasoning', {text:block.thinking});
      else if (block.type === 'tool_use' && string(block.name)) {
        const name = block.name;
        if (string(block.id)) {
          state.skills.delete(block.id);
          state.tools.delete(block.id);
          state.tools.set(block.id, name);
          while (state.tools.size > WATCH_LIMITS.toolCacheMax) state.tools.delete(state.tools.keys().next().value);
        }
        const input = object(block.input) ? block.input : {};
        if (name === 'Skill' && string(input.skill)) {
          const fields = skillFields(input.skill);
          if (string(block.id)) {
            state.skills.set(block.id, fields);
            while (state.skills.size > WATCH_LIMITS.toolCacheMax) state.skills.delete(state.skills.keys().next().value);
          }
          emit('tool', {tool:name, ...fields, ...(string(input.args) && input.args ? {text:input.args} : {})});
        } else if (name === 'Bash') {
          if (bashReadsArcSkill(input.command)) emit('tool', {tool:name, skill:'arc'});
          emit('command', string(input.command) ? {text:input.command} : {});
          if (string(block.id)) {
            state.deletes.delete(block.id);
            const paths = input.run_in_background === true ? [] : deletionPaths(input.command,string(obj.cwd) ? obj.cwd : state.cwd);
            if (paths.length) state.deletes.set(block.id, paths);
            while (state.deletes.size > WATCH_LIMITS.toolCacheMax) state.deletes.delete(state.deletes.keys().next().value);
          }
        } else if (['Write','Edit','MultiEdit','NotebookEdit'].includes(name)) {
          if (string(block.id)) {
            const entry = {name, path:[input.file_path,input.notebook_path].find(string),
              counts:name === 'Write' ? contentCounts(input.content) : editCounts(name,input)};
            state.writes.delete(block.id);
            state.writes.set(block.id, entry);
            if (name !== 'Write') state.pendingEdits.push(entry);
            while (state.writes.size > WATCH_LIMITS.toolCacheMax) state.writes.delete(state.writes.keys().next().value);
          }
        } else if (['Agent','Task'].includes(name)) {
          const agent = string(input.subagent_type) ? input.subagent_type : '';
          const description = string(input.description) ? input.description : '';
          emit('spawn', {text:agent && description ? `${agent}: ${description}` : agent || description});
        } else if (name === 'Read' && isArcSkillPath(input.file_path)) {
          emit('tool', {tool:name, skill:'arc'});
        } else if (['Read','Grep','Glob','WebFetch','WebSearch'].includes(name)) {
          const target = [input.file_path,input.pattern,input.path,input.url,input.query].find(string);
          emit('tool', {tool:name, ...(target === undefined ? {} : {text:target})});
        } else if (name === 'SubagentHandback' && string(input.message) && input.message) {
          emit('agent', {text:input.message});
        } else if (name === 'mcp__bridge_shell__run' && bridgeShellText(input)) {
          emit('command', {text:bridgeShellText(input)});
        } else if (name.startsWith('mcp__arc__arc_')) {
          const text = arcMcpCallText(name.slice('mcp__arc__'.length), input);
          emit('tool', {tool:'arc', text:text.slice('arc '.length)});
        } else {
          let plugin;
          if (name.startsWith('mcp__plugin_')) {
            const parts = name.split('__');
            const rest = parts[1].slice('plugin_'.length), i = rest.indexOf('_');
            if (parts.length >= 3 && i > 0) plugin = rest.slice(0,i);
          }
          emit('tool', {tool:name, ...(plugin === undefined ? {} : {plugin})});
        }
        if (name === 'SubagentHandback' && !turnEnded) {
          emit('turn_end');
          turnEnded = true;
        }
      }
    }
    if (message.stop_reason === 'end_turn' && !turnEnded) emit('turn_end');
    return events;
  } catch { return []; }
}
