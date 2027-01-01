import {readFileSync} from 'node:fs';
import path from 'node:path';
import {bridgeTools, parseCompositeProfile} from '../../../lib/runtime/role-bridge-args.mjs';

// On win32 the default policy holds a Codex target, and a detached supervisor uses only that policy, so target-independent
// bridge tests run against a Claude target delegated from a Codex host instead. The Claude scenario below keeps the thread id and the result text of the Codex one.
export const CLAUDE_TARGET = process.platform === 'win32';
const WRITERS = new Set(['arc_implementer', 'arc_tester']);
const SUFFIX = {arc_scouter: 'scouter', arc_architect: 'architect', arc_planner: 'planner', arc_reviewer: 'reviewer'};

// Returns the Claude-target options for a Codex-target request, or null when the request cannot be expressed that way.
export function claudeTargetOptions(options) {
  const roles = options.roles ?? {arc_planner: 'codex'};
  const hostPlatform = options.hostPlatform ?? 'claude';
  const entries = Object.entries(roles);
  if (hostPlatform !== 'claude' || !entries.length || entries.some(([role, platform]) => platform !== 'codex' || WRITERS.has(role))) return null;
  return {...options, roles: Object.fromEntries(entries.map(([role]) => [role, 'claude'])), hostPlatform: 'codex'};
}

export function claudeTools(f, suffix) {
  return bridgeTools(parseCompositeProfile('claude', readFileSync(path.join(f.claudeHome, `agents/arc-routing-${suffix}.md`))).tools);
}

const isPlainCodexRun = events => events.length === 2 && events[0]?.type === 'thread.started' && events[1]?.type === 'turn.completed';

// Translates a codexOk-style scenario into the equivalent Claude one.
export function claudeScenarioFrom(f, scenario, roles) {
  const {events, outputFile, writes = [], ...rest} = scenario;
  // Extra Codex events (error text, noise lines) ride along between the Claude init and result events.
  const extra = events && !isPlainCodexRun(events) ? events.filter(event => !['thread.started', 'turn.completed'].includes(event.type)) : [];
  const thread = events?.[0]?.thread_id ?? 'sess-1';
  const role = Object.keys(roles).find(name => SUFFIX[name]);
  const tools = claudeTools(f, SUFFIX[role]);
  const init = {type: 'system', subtype: 'init', session_id: thread, tools, model: 'claude-haiku-5-5', permissionMode: 'default'};
  const result = {type: 'result', subtype: 'success', is_error: false, session_id: thread, result: outputFile ?? 'claude done'};
  const transcript = {path: path.join(f.claudeHome, 'projects/proj', `${thread}.jsonl`), content: JSON.stringify({type: 'assistant', output_config: {effort: 'low'}}) + '\n'};
  return {...rest, events: [init, ...extra, result], writes: [transcript, ...writes.filter(write => !/rollout-/.test(write.path))]};
}

// A Codex-looking handle over the Claude fake CLI: same record file, scenarios translated.
export function codexAlias(f, roles) {
  const alias = Object.create(f.claude);
  alias.setScenario = scenario => f.claude.setScenario(claudeScenarioFrom(f, scenario, roles));
  return alias;
}
