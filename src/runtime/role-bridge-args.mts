// Pure helpers that turn an installed arc-routing profile into role-specific Claude/Codex CLI arguments. No processes are started here.
import crypto from 'node:crypto';
import {realpathSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {GROK_CONTRACT} from './grok-stream.mjs';
import {GEMINI_CONTRACT} from './gemini-stream.mjs';
import {getPlatform} from './platform-registry.mjs';
import {BRIDGE_GATE_RESULTS, CODEX_PROFILE_ARGS_FORM, CODEX_PROFILE_GIT_ENTRIES, DEFAULT_POLICY, RELEASE_CONDITIONS, effectiveClaudeSandboxSettings} from './role-dispatch-policy.mjs';
import {COMMAND_TOOL_NAME} from './sandbox-command-server.mjs';
import {TOOL_PATHS, TOOL_UNIX_SOCKETS} from './tool-access.mjs';
import type {ToolContext, ToolGrants} from './tool-access.mjs';
import type {RoutingPolicy} from './role-dispatch-policy.mjs';

// Composite profile fields and bridge request JSON (profile, options); the parsers and builders check fields before use.
type Dict=Record<string,any>;
// Per-platform argument builder options JSON; each builder declares its own fields.
type JsonInput=any;
type Profile={name:string;description:string;model:string;effort:string;tools:string[]|null;instructions:string};
type BridgeImplementation={parse:(text:string)=>Profile;buildArgs:(options:JsonInput)=>string[]};
type CodexEntry=[string,string];
type PathApi=typeof path.win32;

const ROLES = ['arc_scouter', 'arc_architect', 'arc_planner', 'arc_implementer', 'arc_tester', 'arc_reviewer'];
const deepFreeze = <T extends object>(value:T):Readonly<T> => { for (const child of Object.values(value)) if (child && typeof child === 'object') deepFreeze(child); return Object.freeze(value); };
export const ROLE_BRIDGE_PERMISSIONS = deepFreeze({
  claude: {
    arc_scouter: {permissionMode: 'default', sandbox: false, allowedTools: ['WebFetch', 'WebSearch']},
    arc_architect: {permissionMode: 'default', sandbox: false},
    arc_planner: {permissionMode: 'default', sandbox: false},
    arc_implementer: {permissionMode: 'acceptEdits', sandbox: true}, arc_tester: {permissionMode: 'default', sandbox: true}, arc_reviewer: {permissionMode: 'default', sandbox: false}
  },
  gemini: {
    arc_scouter: {approvalMode: 'plan', sandbox: false}, arc_architect: {approvalMode: 'plan', sandbox: false}, arc_planner: {approvalMode: 'plan', sandbox: false},
    arc_implementer: {approvalMode: 'auto_edit', sandbox: true}, arc_tester: {approvalMode: 'auto_edit', sandbox: true}, arc_reviewer: {approvalMode: 'plan', sandbox: false}
  },
  grok: {
    arc_scouter: {permissionMode: 'plan', sandbox: 'read-only', deny: GROK_CONTRACT.readOnlyDeny},
    arc_architect: {permissionMode: 'plan', sandbox: 'read-only', deny: GROK_CONTRACT.readOnlyDeny},
    arc_planner: {permissionMode: 'plan', sandbox: 'read-only', deny: GROK_CONTRACT.readOnlyDeny},
    arc_reviewer: {permissionMode: 'plan', sandbox: 'read-only', deny: GROK_CONTRACT.readOnlyDeny},
    arc_implementer: {permissionMode: 'acceptEdits', sandbox: 'custom', deny: []},
    arc_tester: {permissionMode: 'acceptEdits', sandbox: 'custom', deny: []},
  },
  codex: {
    arc_scouter: {sandboxMode: 'read-only', search: true}, arc_architect: {sandboxMode: 'read-only', search: false}, arc_planner: {sandboxMode: 'read-only', search: false},
    arc_implementer: {sandboxMode: 'workspace-write', search: false}, arc_tester: {sandboxMode: 'workspace-write', search: false}, arc_reviewer: {sandboxMode: 'read-only', search: false}
  }
} as Record<string,Record<string,Dict>>);

const WINDOWS_SANDBOX_GATES = new Map([['codex', 'GW1'], ['claude', 'GW2']]);
// The first build with the mxc sandbox. The check before each start decides whether its revision is sufficient.
const WINDOWS_SANDBOX_MIN_BUILD = 26100;

/** Static Windows hold: the measured gate first, then the OS build. An unreadable release holds. */
export function platformSandboxHold({platform, role, hostOs, policy = DEFAULT_POLICY, osRelease = os.release()}:{platform:string;role:string;hostOs:NodeJS.Platform;policy?:RoutingPolicy;osRelease?:string}):null|{reasonCode:'platform_sandbox_unmeasured'|'windows_sandbox_unsupported';message:string} {
  if (hostOs !== 'win32') return null;
  const permissions = ROLE_BRIDGE_PERMISSIONS[platform]?.[role];
  if (permissions?.sandbox !== true && typeof permissions?.sandbox !== 'string' && typeof permissions?.sandboxMode !== 'string') return null;
  const gate = WINDOWS_SANDBOX_GATES.get(platform);
  if (gate === undefined || (policy.gates ?? BRIDGE_GATE_RESULTS)[gate] !== 'pass') {
    return {
      reasonCode: 'platform_sandbox_unmeasured',
      message: `Delegating this role to ${getPlatform(platform)!.label} on Windows is not available yet: the platform's sandbox has not been measured on Windows. Route this role to a native platform or use Standalone.`,
    };
  }
  const build = /^10\.0\.(\d+)$/.exec(osRelease)?.[1];
  if (build === undefined || Number(build) < WINDOWS_SANDBOX_MIN_BUILD) {
    return {reasonCode: 'windows_sandbox_unsupported', message: RELEASE_CONDITIONS.windows_sandbox_unsupported};
  }
  return null;
}

const BRIDGE_IMPLEMENTATIONS = new Map<string,BridgeImplementation>([
  ['claude', {parse: parseClaude, buildArgs: buildClaudeArgs}],
  ['codex', {parse: parseCodex, buildArgs: buildCodexArgs}],
  ['gemini', {parse: parseGemini, buildArgs: buildGeminiArgs}],
  ['grok', {parse: parseGrok, buildArgs: buildGrokArgs}],
]);
export const BRIDGE_PLATFORM_IDS = Object.freeze([...BRIDGE_IMPLEMENTATIONS.keys()]);

const bad:(message:string)=>never = (message:string):never => { throw Error(`Invalid composite profile: ${message}`); };
const unquote = (raw:string) => {
  const value = raw.trim();
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) { try { return JSON.parse(value); } catch { bad('unsupported string escape'); } }
  if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
  return value;
};

function parseClaude(text:string) {
  const lines = text.split('\n').map(line => line.replace(/\r$/, ''));
  if (lines[0] !== '---') bad('missing frontmatter');
  const end = lines.indexOf('---', 1);
  if (end < 0) bad('unterminated frontmatter');
  const fields:Record<string,string> = {}; let tools:string[]|null = null, inTools = false;
  for (const line of lines.slice(1, end)) {
    const item = /^[ \t]+-[ \t]+(\S.*?)[ \t]*$/.exec(line);
    if (item) { if (!inTools) bad('unexpected list item'); tools!.push(unquote(item[1])); continue; }
    const field = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*?)[ \t]*$/.exec(line);
    if (!field) { if (line.trim() === '') continue; bad('unrecognized frontmatter line'); }
    inTools = false;
    if (field[1] === 'tools') { if (field[2] !== '') bad('tools must be a block list'); if (tools !== null) bad('duplicate tools'); tools = []; inTools = true; continue; }
    if (Object.hasOwn(fields, field[1])) bad(`duplicate ${field[1]}`);
    fields[field[1]] = unquote(field[2]);
  }
  for (const key of ['name', 'description', 'model', 'effort']) if (typeof fields[key] !== 'string' || fields[key] === '') bad(`missing ${key}`);
  if (tools !== null && tools.length === 0) bad('empty tools');
  const instructions = lines.slice(end + 1).join('\n');
  if (instructions.trim() === '') bad('empty instructions');
  return {name: fields.name, description: fields.description, model: fields.model, effort: fields.effort, tools, instructions};
}

// Managed Gemini profiles use scalar-only frontmatter. Keep this independent of installer imports.
function parseGemini(text:string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/.exec(text);
  if (!match || !match[2].trim()) bad('missing Gemini frontmatter or instructions');
  const fields:Record<string,string> = {};
  const nonStringScalar = /^(?:~|null|true|false|yes|no|on|off|[-+]?(?:\.inf|\.nan|0[xob][0-9a-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.[\d_]+)(?:e[-+]?\d+)?)|\d{4}-\d{2}-\d{2}(?:[Tt ].*)?)$/i;
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([a-z][a-zA-Z0-9_-]*): (.+)$/.exec(line);
    if (!entry || Object.hasOwn(fields, entry[1])) bad('malformed or duplicate Gemini field');
    const value = entry[2];
    if (value !== value.trim() || /[\p{Cc}\u2028\u2029{}#&*!|>"']/u.test(value)
      || /^(?:[-?:](?:\s|$)|[\[\],%@`])/.test(value) || value.includes(': ') || nonStringScalar.test(value)) bad('unsupported Gemini scalar');
    fields[entry[1]] = value;
  }
  for (const key of ['name', 'description', 'model']) if (!fields[key]) bad(`missing ${key}`);
  if (Object.hasOwn(fields, 'effort')) bad('Gemini effort must be omitted');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(fields.model)) bad('invalid Gemini model');
  return {name: fields.name, description: fields.description, model: fields.model, effort: 'default', tools: null, instructions: match[2].replaceAll('\r\n', '\n')};
}

// ARC Grok metadata uses the same scalar grammar with an exact key set.
export function parseGrok(text:string) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]+)$/.exec(text);
  if (!match || !match[2].trim()) bad('missing Grok frontmatter or instructions');
  const fields:Record<string,string> = {};
  const nonStringScalar = /^(?:~|null|true|false|yes|no|on|off|[-+]?(?:\.inf|\.nan|0[xob][0-9a-f_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.[\d_]+)(?:e[-+]?\d+)?)|\d{4}-\d{2}-\d{2}(?:[Tt ].*)?)$/i;
  for (const line of match[1].split(/\r?\n/)) {
    const entry = /^([a-z][a-zA-Z0-9_-]*): (.+)$/.exec(line);
    if (!entry || Object.hasOwn(fields, entry[1])) bad('malformed or duplicate Grok field');
    const value = entry[2];
    if (value !== value.trim() || /[\p{Cc}\u2028\u2029{}#&*!|>"']/u.test(value)
      || /^(?:[-?:](?:\s|$)|[\[\],%@`])/.test(value) || value.includes(': ') || nonStringScalar.test(value)) bad('unsupported Grok scalar');
    fields[entry[1]] = value;
  }
  for (const key of ['name', 'description', 'model']) if (!fields[key]) bad(`missing ${key}`);
  if (Object.keys(fields).length !== 3) bad('Grok fields must be exactly name, description, model');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(fields.model)) bad('invalid Grok model');
  return {name: fields.name, description: fields.description, model: fields.model, effort: 'default', tools: null, instructions: match[2].replaceAll('\r\n', '\n')};
}

const ESCAPES:Record<string,string> = {b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\'};
// Decodes a TOML multiline basic string body; returns null when it is not terminated by """ on the same logical line.
function readMultiline(lines:string[], index:number, rest:string) {
  let out = '', buffer = rest, line = index;
  for (;;) {
    for (let i = 0; i < buffer.length; i++) {
      const ch = buffer[i];
      if (ch === '"' && buffer.startsWith('"""', i)) {
        if (!/^(?:"{0,2})[ \t]*(?:#.*)?$/.test(buffer.slice(i + 3))) bad('unsupported developer_instructions terminator');
        return {value: out + buffer.slice(i + 3).match(/^"*/)![0], next: line + 1};
      }
      if (ch !== '\\') { out += ch; continue; }
      const next = buffer[i + 1];
      if (next === undefined) { // line-ending backslash trims following whitespace and newlines
        let j = line + 1; while (j < lines.length && /^[ \t]*$/.test(lines[j])) j++;
        if (j >= lines.length) bad('unterminated developer_instructions');
        out += ''; buffer = lines[j].replace(/^[ \t]+/, ''); line = j; i = -1; continue;
      }
      if (Object.hasOwn(ESCAPES, next)) { out += ESCAPES[next]; i++; continue; }
      const width = next === 'u' ? 4 : next === 'U' ? 8 : 0, hex = buffer.slice(i + 2, i + 2 + width);
      if (!width || !new RegExp(`^[0-9A-Fa-f]{${width}}$`).test(hex)) bad('invalid escape in developer_instructions');
      try { out += String.fromCodePoint(parseInt(hex, 16)); } catch { bad('invalid code point in developer_instructions'); }
      i += 1 + width;
    }
    line++;
    if (line >= lines.length) bad('unterminated developer_instructions');
    out += '\n'; buffer = lines[line];
  }
}
function parseCodex(text:string) {
  const lines = text.split('\n').map(line => line.replace(/\r$/, '')), fields:Record<string,string> = {};
  let instructions:string|null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^[ \t]*\[/.test(line)) break;
    const multi = /^developer_instructions[ \t]*=[ \t]*"""(.*)$/.exec(line);
    if (multi) {
      if (instructions !== null) bad('duplicate developer_instructions');
      const rest = multi[1], result = readMultiline(lines, i, rest === '' ? '' : rest);
      // A newline directly after the opening delimiter is trimmed; readMultiline starts at an empty remainder, so skip that join.
      instructions = rest === '' ? result.value.replace(/^\n/, '') : result.value; i = result.next - 1; continue;
    }
    if (/^developer_instructions[ \t]*=/.test(line)) bad('developer_instructions must be a multiline string');
    const single = /^(name|description|model|model_reasoning_effort)[ \t]*=[ \t]*("(?:[^"\\]|\\.)*")[ \t]*(?:#.*)?$/.exec(line);
    if (single) { if (Object.hasOwn(fields, single[1])) bad(`duplicate ${single[1]}`); fields[single[1]] = unquote(single[2]); continue; }
    if (/^(name|description|model|model_reasoning_effort)[ \t]*=/.test(line)) bad(`${line.split('=')[0].trim()} must be a one-line string`);
  }
  for (const key of ['name', 'description', 'model', 'model_reasoning_effort']) if (typeof fields[key] !== 'string' || fields[key] === '') bad(`missing ${key}`);
  if (instructions === null || instructions.trim() === '') bad('missing developer_instructions');
  return {name: fields.name, description: fields.description, model: fields.model, effort: fields.model_reasoning_effort, tools: null, instructions};
}

/** Narrow extractor: the installed runtime cannot import lib/models, so only the managed profile shapes are accepted. */
export function parseCompositeProfile(platform:string, bytes:Buffer|string|null|undefined) {
  const implementation = BRIDGE_IMPLEMENTATIONS.get(platform);
  if (!implementation) bad('unknown platform');
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes ?? '');
  let text:string;
  try { text = new TextDecoder('utf-8', {fatal: true}).decode(buffer); } catch { bad('not valid UTF-8'); }
  if (text.charCodeAt(0) === 0xfeff) bad('unexpected BOM');
  return implementation.parse(text);
}

export function buildBridgeArgs(platform:string, options:Dict) {
  const implementation = BRIDGE_IMPLEMENTATIONS.get(platform);
  if (!implementation) bad('unknown platform');
  return implementation.buildArgs(options);
}

const permissionsFor = (platform:string, role:string) => {
  if (!ROLES.includes(role)) throw Error(`Unknown role: ${role}`);
  return ROLE_BRIDGE_PERMISSIONS[platform][role];
};
const requireText = (value:unknown, label:string):string => { if (typeof value !== 'string' || value === '') throw Error(`Missing ${label}`); return value; };

/** Claude permission rule for reading one path; win32 paths use the //c/dir form Claude matches after POSIX conversion. */
export function claudeReadRule(name:string, kind:string, platform:string=process.platform) {
  const suffix = kind === 'dir' ? '/**' : '';
  if (platform !== 'win32') return `Read(/${name}${suffix})`;
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(name);
  if (!match) throw Object.assign(Error('Claude Read rules need a drive-letter path on Windows'), {reasonCode: 'permission_scope_unverified'});
  return `Read(//${match[1].toLowerCase()}/${match[2].replaceAll('\\', '/')}${suffix})`;
}

function claudeSettingsFor(base:Dict, toolContext:ToolContext|null, hostOs:string=process.platform) {
  if (toolContext === null) return {...base};
  const {grants, scratch, forbidden, secretEnvNames} = toolContext;
  const permissions = {...base.permissions};
  const filesystem = {...base.sandbox.filesystem};
  if (grants.network === 'domains') {
    const reads = [...forbidden.readWhenExternal].sort((a, b) => a.path < b.path ? -1 : Number(a.path > b.path));
    // Claude 2.1.327, 2026-11-24, MI-7
    const readRules = reads.map(({path: name, kind}) => claudeReadRule(name, kind, hostOs));
    permissions.deny = [...permissions.deny, ...readRules];
    // Claude 2.1.327, 2026-11-24, MI-9
    filesystem.denyRead = reads.map(entry => entry.path);
  }
  if (grants.paths.length) filesystem.allowWrite = grants.paths.map((id:string) => TOOL_PATHS[id]).sort();
  const sandbox = {...base.sandbox, filesystem};
  if (grants.network !== null) {
    // Claude 2.1.327, 2026-11-24, MI-5
    sandbox.network = {
      allowedDomains: ['localhost', '127.0.0.1', ...[...grants.domains].sort()],
      allowLocalBinding: true,
      allowUnixSockets: [path.join(scratch, 'sock'), ...grants.unixSockets.map((id:string) => TOOL_UNIX_SOCKETS[id]).sort()],
    };
  }
  // Claude 2.1.327, 2026-11-24, MI-6
  const values = new Map<string,string>([...toolContext.env, ...secretEnvNames.map(name => [name, ''])] as [string,string][]);
  const env = Object.fromEntries([...values.keys()].sort().map(name => [name, values.get(name)]));
  return {permissions, sandbox, env};
}

export const PAIR_TOOL_NAMES:readonly string[] = Object.freeze(['mcp__arc-pair__pair_send', 'mcp__arc-pair__pair_wait']);

export function bridgeTools(tools:string[]):string[] {
  return tools.filter(tool => !PAIR_TOOL_NAMES.includes(tool));
}

/** Appended to the profile instructions of a win32 Claude writer (spec 4.6). `<S>` is the scratch folder of the dispatch. */
export const WINDOWS_COMMAND_TOOL_GUIDANCE = [
  '# Windows command tool',
  '- Bash is not available in this session. Run every command with the `mcp__bridge_shell__run` tool. It runs inside a sandbox: only the worktree, `<S>` and TEMP are writable, `.git` and `.codex` are read-only, and external hosts are unreachable. 127.0.0.1 is reachable only when this dispatch grants loopback.',
  '- TEMP is private to one command and is deleted when that command ends. Put files that a later command needs under `<S>`.',
  '- Pass exactly one of `argv` (an array, no shell) or `command` with `shell` (`powershell` by default, or `cmd`). Windows PowerShell 5.1 has no `&&`; use `shell: "cmd"` for it.',
  '- Call npm and npx as `npm.cmd` and `npx.cmd` in PowerShell, or use `shell: "cmd"`.',
  '- Git Bash and other msys programs do not start in this sandbox. Run Git as `git.exe`. Report a check that needs Bash as a host-only environment constraint.',
  '- PowerShell reports a failed native command as exit code 1. Use `argv`, or end with `exit $LASTEXITCODE`, when the exact code matters.',
  '- CLI home folders such as `~/.claude` are unreadable from commands. Use the Read tool for ARC references.',
].join('\n');

/** The built-in tools of a win32 Claude writer. Its commands run only through the command tool. */
export const withoutBash = (tools:string[]) => tools.filter(tool => tool !== 'Bash');

// Claude Code 2.1.358 reads `[…]` in a rule path as a character class, also across folders, so the rule misses the folder. `*` and `?` are
// wildcards. `{` and `}` were literal there, but other glob forms expand them. Parentheses, inner spaces and `!` are safe. The CLI itself refuses paths with `~1`.
const RULE_PATTERN = /[[\]{}*?]/;

/** The pair diffs of this repository, when a Claude Reviewer cannot reach them from its worktree. Null when nothing has to be opened. */
export function claudeReviewFolder({platform, role, worktree, gitCommonDir}:{platform:string;role:string;worktree:string;gitCommonDir?:string}):string|null {
  if (platform !== 'claude' || role !== 'arc_reviewer' || !gitCommonDir) return null;
  const folder = path.join(gitCommonDir, 'arc', 'review'), relative = path.relative(worktree, folder);
  const outside = relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative);
  return outside && !RULE_PATTERN.test(folder) ? folder : null;
}

/** Null when a rule could not name the folder exactly. A link in the path gets a second rule for the real folder. */
function claudeReviewAccess(folder:string, realpath:(name:string) => string, hostOs:NodeJS.Platform) {
  let real = folder;
  try { real = realpath(folder); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
  }
  const names = [...new Set([folder, real])];
  if (names.some(name => RULE_PATTERN.test(name) || hostOs === 'win32' && !/^[A-Za-z]:[\\/]/.test(name))) return null;
  const rules = names.map(name => claudeReadRule(name, 'dir', hostOs));
  return {permissions: {allow: [rules[0]], deny: rules.map(rule => rule.replace(/^Read/, 'Edit'))}};
}

/**
 * `--restricted` keeps the file tools inside the worktree, so a win32 writer reads the ARC references through `--add-dir`.
 * `acceptEdits` could also write there: the option and the rules that deny it are built here together (spec 4.8).
 * `Edit` rules cover every file writing tool. A junction or an 8.3 name in the path gets a second rule for the real folder.
 */
function claudeReferenceAccess(claudeHome:string, realpath:(name:string) => string) {
  const folder = path.win32.join(claudeHome, 'skills', 'arc'), read = claudeReadRule(folder, 'dir', 'win32');
  let real = folder;
  try { real = realpath(folder); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw permissionScopeError('The ARC references folder cannot be resolved');
  }
  if ([folder, real].some(name => RULE_PATTERN.test(name))) throw permissionScopeError('The ARC references folder has a name that a permission rule reads as a pattern');
  const deny = [...new Set([read, claudeReadRule(real, 'dir', 'win32')])].map(rule => rule.replace(/^Read/, 'Edit'));
  return {args: ['--add-dir', folder], allow: [read], deny};
}

/** A win32 Claude writer: no built-in shell, no sandbox settings, one MCP server. Every missing input throws. */
function buildWindowsClaudeWriterArgs({profile, permissionMode, scratch, mcpConfigPath, claudeHome, sessionId, realpath}:{profile:Dict;permissionMode:string;scratch:string;mcpConfigPath:string|null;claudeHome:string|null;sessionId:string|null;realpath:(name:string) => string}) {
  const config = requireText(mcpConfigPath, 'mcpConfigPath'), references = claudeReferenceAccess(requireText(claudeHome, 'claudeHome'), realpath);
  if (!path.win32.isAbsolute(config)) throw Error('Absolute mcpConfigPath required');
  const guidance = WINDOWS_COMMAND_TOOL_GUIDANCE.replaceAll('<S>', () => scratch);
  // Commands cannot read the Claude home, so the ARC references are opened for Read. `.codex` could change the policy of later commands.
  const settings = {permissions: {allow: references.allow, deny: ['Edit(./.git/**)', 'Edit(./.codex/**)', ...references.deny]}};
  // `--add-dir` takes several values: another option must follow it.
  return ['-p', '--restricted', '--output-format', 'stream-json', '--verbose', '--model', requireText(profile.model, 'model'), '--effort', requireText(profile.effort, 'effort'),
    '--append-system-prompt', `${requireText(profile.instructions, 'instructions')}\n\n${guidance}`, '--tools', withoutBash(bridgeTools(profile.tools)).join(','), '--permission-mode', permissionMode,
    '--allowedTools', COMMAND_TOOL_NAME, ...references.args, '--settings', JSON.stringify(settings), '--strict-mcp-config', '--mcp-config', config,
    ...(sessionId !== null ? ['--resume', requireText(sessionId, 'sessionId')] : [])];
}

export function buildClaudeArgs({role, profile, sessionId = null, policy = DEFAULT_POLICY, toolContext = null, hostOs = process.platform, mcpConfigPath = null, claudeHome = null, realpath = realpathSync.native, reviewDir = null}:{role:string;profile?:Dict|null;sessionId?:string|null;policy?:RoutingPolicy;toolContext?:ToolContext|null;hostOs?:NodeJS.Platform;mcpConfigPath?:string|null;claudeHome?:string|null;realpath?:(name:string) => string;reviewDir?:string|null}) {
  const permissions = permissionsFor('claude', role);
  if (!Array.isArray(profile?.tools)) throw Error('Claude profile tools are required');
  const tools = bridgeTools(profile.tools);
  if (tools.length === 0) throw Error('Claude profile tools are required');
  // Throws for a writer whose tool access the command tool cannot confine, also without a tool context.
  if (windowsSandboxRequest({platform: 'claude', role, grants: toolContext?.grants ?? null, hostOs})) {
    return buildWindowsClaudeWriterArgs({profile, permissionMode: permissions.permissionMode, scratch: toolContext!.scratch, mcpConfigPath, claudeHome, sessionId, realpath});
  }
  const args = ['-p', '--safe-mode', '--output-format', 'stream-json', '--verbose', '--model', requireText(profile.model, 'model'), '--effort', requireText(profile.effort, 'effort'),
    '--append-system-prompt', requireText(profile.instructions, 'instructions'), '--tools', tools.join(','), '--permission-mode', permissions.permissionMode];
  if (permissions.allowedTools) {
    if (!permissions.allowedTools.every((tool:string) => tools.includes(tool))) throw Error('Claude allowedTools must be listed in profile tools');
    args.push('--allowedTools', permissions.allowedTools.join(','));
  }
  if (permissions.sandbox) {
    const settings = effectiveClaudeSandboxSettings(policy);
    if (settings === null) throw Error('Claude sandbox settings are not available for this role');
    args.push('--settings', JSON.stringify(claudeSettingsFor(settings, toolContext, hostOs)));
  }
  if (reviewDir !== null) {
    const review = claudeReviewAccess(reviewDir, realpath, hostOs);
    // `--add-dir` takes several values: another option must follow it.
    if (review !== null) args.push('--add-dir', reviewDir, '--settings', JSON.stringify(review));
  }
  args.push('--strict-mcp-config');
  if (sessionId !== null) args.push('--resume', requireText(sessionId, 'sessionId'));
  return args;
}

const codexProtectionPaths = (worktree:string, paths:PathApi) => [paths.join(worktree, '.git'), paths.join(worktree, '.codex')];

export function assertCodexProtection(entries:CodexEntry[], worktree:string, paths:PathApi = path) {
  if (!codexProtectionPaths(worktree, paths).every((name, index) =>
    entries[index]?.[0] === name && entries[index]?.[1] === 'read' && entries[index]?.length === 2)) {
    throw Error('Codex profile protection entries missing');
  }
}

type CodexProfileContext = Pick<ToolContext,'grants'|'scratch'|'forbidden'>&{worktree:string;gitDir?:string;gitCommonDir?:string;hostDir?:string|null};
type CodexProfileForm = {name?:string;paths?:PathApi;denied?:readonly string[]};

export function codexFilesystemEntries({worktree, gitDir, gitCommonDir, hostDir, grants, forbidden}:Omit<CodexProfileContext,'scratch'>, toolPaths:Readonly<Record<string,string>> = TOOL_PATHS,
  {paths = path, denied = []}:CodexProfileForm = {}) {
  const protectedPaths = codexProtectionPaths(worktree, paths);
  if (CODEX_PROFILE_GIT_ENTRIES) protectedPaths.push(...[gitDir, gitCommonDir].filter(Boolean) as string[]);
  const entries:CodexEntry[] = [...new Set(protectedPaths)].map(name => [name, 'read']);
  if (hostDir) entries.push([hostDir, 'read']);
  for (const name of grants.paths.map((id:string) => toolPaths[id]).sort()) {
    if (!paths.isAbsolute(name)) throw Error('Absolute tool path required');
    entries.push([name, 'write']);
  }
  const none = grants.network === 'domains' ? [...forbidden.readWhenExternal.map(entry => entry.path), ...denied] : denied;
  for (const name of [...new Set(none)].sort()) entries.push([name, 'none']);
  return entries;
}

export function renderCodexTable(entries:CodexEntry[]) {
  return '{' + entries.map(([key, value]) => JSON.stringify(key) + '=' + JSON.stringify(value)).join(',') + '}';
}

const CODEX_PROFILE_NAME = 'arc_bridge';

function codexProfileSelection(network:ToolGrants['network'], name = CODEX_PROFILE_NAME) {
  if (CODEX_PROFILE_ARGS_FORM === 'B') {
    return ['-c', `default_permissions=${JSON.stringify(name)}`, ...(network !== null ? ['-c', 'features.network_proxy=true'] : [])];
  }
  return ['-P', name, ...(network !== null ? ['--enable', 'network_proxy'] : [])];
}

function codexProfileSettings(context:CodexProfileContext, worktree:string, toolPaths:Readonly<Record<string,string>>, form:CodexProfileForm = {}) {
  const {grants, scratch} = context, {name = CODEX_PROFILE_NAME, paths = path} = form;
  const entries = codexFilesystemEntries(context, toolPaths, form);
  assertCodexProtection(entries, worktree, paths);
  const profile = `permissions.${name}`;
  const settings:string[] = ['-c', `${profile}.extends=":workspace"`, '-c', `${profile}.filesystem=${renderCodexTable(entries)}`];
  if (grants.network !== null) {
    const domains:CodexEntry[] = ['127.0.0.1', ...[...grants.domains].sort()].map(name => [name, 'allow']);
    const sockets:CodexEntry[] = [paths.join(scratch, 'sock'), ...grants.unixSockets.map((id:string) => TOOL_UNIX_SOCKETS[id]).sort()].map(name => [name, 'allow']);
    settings.push('-c', `${profile}.network.enabled=true`,
      '-c', `${profile}.network.domains=${renderCodexTable(domains)}`,
      '-c', `${profile}.network.allow_local_binding=true`,
      '-c', `${profile}.network.unix_sockets=${renderCodexTable(sockets)}`);
  }
  return settings;
}

export type WindowsSandboxKind = 'read-only'|'workspace'|'workspace-loopback';
/** profileId is 32 lowercase hex digits. A trusted repository config merges into a profile of the same name, so every dispatch gets its own. */
export type WindowsSandboxLayout = {worktree:string;scratch:string;denied:readonly string[];profileId:string};
export type WindowsSandboxRequest = {
  kind:WindowsSandboxKind;
  commandTool:boolean;
  sandboxCli:'codex';
  minCliVersion:string|null;
  args:(layout:WindowsSandboxLayout) => string[];
};

const permissionScopeError = (message:string) => Object.assign(Error(message), {reasonCode: 'permission_scope_unverified'});
const WINDOWS_SANDBOX_ENGINE = ['-c', 'windows.sandbox="mxc"'];
const codexSandboxMode = (mode:string) => ['-c', `sandbox_mode=${JSON.stringify(mode)}`];

/** The profile parts apart, because buildCodexArgs puts the model settings between them. */
function windowsProfileArgs(kind:Exclude<WindowsSandboxKind,'read-only'>, {worktree, scratch, denied, profileId}:WindowsSandboxLayout) {
  const name = `${CODEX_PROFILE_NAME}_${profileId}`;
  const grants:ToolGrants = {network: kind === 'workspace-loopback' ? 'loopback' : null, domains: [], unixSockets: [], paths: [], mechanisms: []};
  const context:CodexProfileContext = {worktree, scratch, grants, forbidden: {write: [], sockets: [], readWhenExternal: [], envWhenExternal: []}};
  return {
    selection: codexProfileSelection(grants.network, name),
    settings: codexProfileSettings(context, worktree, {}, {name, paths: path.win32, denied}),
  };
}

function assertWindowsProfileId(profileId:unknown):asserts profileId is string {
  if (typeof profileId !== 'string' || !/^[0-9a-f]{32}$/.test(profileId)) throw permissionScopeError('Invalid Windows sandbox profile id');
}

/** The one source of the Windows sandbox policy arguments (spec 4.1). */
export function windowsSandboxArgs(kind:WindowsSandboxKind, layout:WindowsSandboxLayout):string[] {
  assertWindowsProfileId(layout.profileId);
  if (kind === 'read-only') return [...WINDOWS_SANDBOX_ENGINE, ...codexSandboxMode(kind)];
  if (kind !== 'workspace' && kind !== 'workspace-loopback') throw permissionScopeError('Unknown Windows sandbox kind');
  const {selection, settings} = windowsProfileArgs(kind, layout);
  return [...WINDOWS_SANDBOX_ENGINE, ...selection, ...settings];
}

/** The Windows sandbox one role needs, or null when its CLI does not run inside the Codex sandbox. */
export function windowsSandboxRequest({platform, role, grants, hostOs}:{platform:string;role:string;grants:ToolGrants|null;hostOs:NodeJS.Platform}):WindowsSandboxRequest|null {
  if (hostOs !== 'win32' || !WINDOWS_SANDBOX_GATES.has(platform)) return null;
  const permissions = permissionsFor(platform, role), commandTool = platform === 'claude';
  if (commandTool && !permissions.sandbox) return null;
  const request = (kind:WindowsSandboxKind):WindowsSandboxRequest => ({
    kind, commandTool, sandboxCli: 'codex', minCliVersion: commandTool ? '2.1.358' : null, args: layout => windowsSandboxArgs(kind, layout),
  });
  if (permissions.sandboxMode === 'read-only') return request('read-only');
  if (grants?.network === null) return request('workspace');
  if (grants?.network === 'loopback') return request('workspace-loopback');
  throw permissionScopeError('The Windows sandbox does not cover this tool access');
}

const CODEX_SANDBOX_NEUTRALIZE_ARGS = [
  '-c', 'sandbox_workspace_write.writable_roots=[]', '-c', 'sandbox_workspace_write.network_access=false',
];

export function codexConfigHasMcpServer(text:string, name:'arc'|'arc-pair'):boolean {
  // Consume quoted tokens before comments, as in tool-access.mjs. Keep only the two
  // relevant quoted key spellings and mask every other string as one opaque token.
  const syntax = text.replace(/("""(?:\\[\s\S]|"{1,2}(?!")|[^"\\])*"{3,5}|'''(?:'{1,2}(?!')|[^'])*'{3,5}|"(?:[^"\\\r\n]|\\[^\r\n])*"|'[^'\r\n]*')|#[^\r\n]*/g, (_match:string, quoted:string|undefined) => {
    if (!quoted) return '';
    if (quoted.startsWith('"""') || quoted.startsWith("'''")) return '\0';
    let key = quoted.slice(1, -1);
    if (quoted.startsWith('"')) {
      key = key.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|.)/g, (escape:string, byte:string|undefined, short:string|undefined, long:string) => {
        const codePoint = Number.parseInt(byte ?? short ?? long, 16);
        return codePoint <= 0x7f ? String.fromCharCode(codePoint) : escape;
      });
    }
    return key === 'mcp_servers' || key === name ? key : '\0';
  });

  const serverTable = new RegExp(String.raw`^\[[ \t]*mcp_servers[ \t]*\.[ \t]*${name}[ \t]*(?:\.|\]$)`);
  const rootServerKey = new RegExp(String.raw`^mcp_servers[ \t]*\.[ \t]*${name}[ \t]*[.=]`);
  const serverKey = new RegExp(String.raw`^${name}[ \t]*[.=]`);
  const inlineServerKey = new RegExp(String.raw`^${name}[ \t]*(?:[.=]|$)`);
  let atRoot = true;
  let inMcpServers = false;
  let inServersInline = false;
  let valueDepth = 0;
  let previous = '';
  for (const rawLine of syntax.split('\n')) {
    const line = rawLine.trim();
    if (valueDepth === 0) {
      if (line.startsWith('[')) {
        if (serverTable.test(line)) return true;
        atRoot = false;
        inMcpServers = /^\[[ \t]*mcp_servers[ \t]*\]$/.test(line);
        continue;
      }
      if (atRoot && rootServerKey.test(line)) return true;
      if (inMcpServers && serverKey.test(line)) return true;
      inServersInline = atRoot && /^mcp_servers[ \t]*=[ \t]*\{/.test(line);
    }
    // Nested arrays and inline tables can span lines with bracketed values.
    for (const token of line.match(/[\[\]{},]|[^\[\]{},\s][^\[\]{},]*/g) ?? []) {
      if (token === '[' || token === '{') valueDepth++;
      else if (token === ']' || token === '}') valueDepth--;
      // The keys of the root servers inline table follow its brace or a comma at the first depth.
      // Codex also accepts a line break between such a key and its equals sign.
      else if (inServersInline && valueDepth === 1 && (previous === '{' || previous === ',') && inlineServerKey.test(token)) return true;
      previous = token;
    }
  }
  return false;
}

export function codexConfigHasArcMcpServer(text:string):boolean {
  return codexConfigHasMcpServer(text, 'arc');
}

export function buildCodexArgs({role, profile, worktree, resultPath, threadId = null, policy = DEFAULT_POLICY, toolContext = null, arcMcpRegistered = false, arcPairMcpRegistered = false, hostOs = process.platform, denied = [], profileId = null}:{role:string;profile?:Dict|null;worktree:string;resultPath:string;threadId?:string|null;policy?:RoutingPolicy;toolContext?:ToolContext|null;arcMcpRegistered?:boolean;arcPairMcpRegistered?:boolean;hostOs?:NodeJS.Platform;denied?:readonly string[];profileId?:string|null},
  {toolPaths = TOOL_PATHS}:{toolPaths?:Readonly<Record<string,string>>} = {}) {
  void policy;
  const permissions = permissionsFor('codex', role);
  const windows = hostOs === 'win32', paths = windows ? path.win32 : path;
  if (typeof resultPath !== 'string' || !paths.isAbsolute(resultPath)) throw Error('Absolute resultPath required');
  const writerContext = permissions.sandboxMode === 'workspace-write' ? toolContext : null;
  const sandbox = windowsSandboxRequest({platform: 'codex', role, grants: writerContext?.grants ?? null, hostOs});
  let selection:string[] = [], sandboxSettings:string[];
  if (sandbox && sandbox.kind !== 'read-only') {
    assertWindowsProfileId(profileId);
    ({selection, settings: sandboxSettings} = windowsProfileArgs(sandbox.kind, {worktree, scratch: writerContext!.scratch, denied, profileId}));
  } else if (writerContext?.grants.mechanisms.includes('codexProfile')) {
    selection = codexProfileSelection(writerContext.grants.network);
    sandboxSettings = codexProfileSettings(writerContext, worktree, toolPaths, {denied});
  } else {
    sandboxSettings = [...codexSandboxMode(permissions.sandboxMode), ...(permissions.sandboxMode === 'workspace-write' ? CODEX_SANDBOX_NEUTRALIZE_ARGS : [])];
  }
  const settings:string[] = [...(windows ? WINDOWS_SANDBOX_ENGINE : []), ...selection];
  settings.push('-m', requireText(profile?.model, 'model'), '-c', `model_reasoning_effort=${JSON.stringify(requireText(profile!.effort, 'effort'))}`,
    '-c', `developer_instructions=${JSON.stringify(requireText(profile!.instructions, 'instructions'))}`);
  settings.push(...sandboxSettings);
  if (arcMcpRegistered === true) settings.push('-c', 'mcp_servers.arc.enabled=false');
  if (arcPairMcpRegistered === true) settings.push('-c', 'mcp_servers.arc-pair.enabled=false');
  settings.push('-c', 'approval_policy="never"');
  for (const [key, value] of writerContext?.env ?? []) {
    settings.push('-c', `shell_environment_policy.set.${key}=${JSON.stringify(value)}`);
  }
  if (selection.length && writerContext!.grants.network === 'domains') {
    settings.push('-c', `shell_environment_policy.exclude=${JSON.stringify(writerContext!.forbidden.envWhenExternal)}`);
  }
  settings.push('-o', resultPath, '-');
  if (threadId !== null) {
    if (typeof threadId !== 'string' || !/^[A-Za-z0-9._-]+$/.test(threadId)) throw Error('Invalid threadId');
    return [...(permissions.search ? ['--search'] : []), 'exec', 'resume', threadId, '--json', ...settings];
  }
  if (typeof worktree !== 'string' || !paths.isAbsolute(worktree)) throw Error('Absolute worktree required');
  return [...(permissions.search ? ['--search'] : []), 'exec', '--json', '-C', worktree, ...settings];
}

export const argsDigest = (args:string[]) => 'sha256:' + crypto.createHash('sha256').update(JSON.stringify(args)).digest('hex');

/** L5 verifies run/observe/cancel and isolation; UUID resume remains unverified. */
export function buildGeminiArgs({role, model, profile, sessionId, policyFile, promptFlag = GEMINI_CONTRACT.prompt, resume = false}:{role:string;model?:string;profile?:Dict|null;sessionId:string;policyFile:string;promptFlag?:string;resume?:boolean}) {
  const permissions = permissionsFor('gemini', role);
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) throw Error('Gemini sessionId must be a UUID');
  if (typeof policyFile !== 'string' || !path.isAbsolute(policyFile)) throw Error('Absolute policyFile required');
  if (promptFlag !== GEMINI_CONTRACT.prompt) throw Error('Unsupported Gemini prompt');
  const selectedModel = requireText(model ?? profile?.model, 'model');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(selectedModel) || selectedModel === 'yolo') throw Error('Invalid Gemini model');
  const args = ['-p', promptFlag, '-m', selectedModel, '-o', 'stream-json', '--session-id', sessionId,
    '--approval-mode', permissions.approvalMode, '--policy', policyFile];
  if (permissions.sandbox) args.push('--sandbox');
  args.push(...GEMINI_CONTRACT.isolationArgs);
  if (resume) args.push(GEMINI_CONTRACT.resumeFlag, sessionId);
  return args;
}

export function buildGrokArgs({role, profile, sessionId, promptFile, sandboxProfile}:{role:string;profile?:Dict|null;sessionId:string;promptFile:string;sandboxProfile?:string}) {
  const permissions = permissionsFor('grok', role);
  if (typeof promptFile !== 'string' || !path.isAbsolute(promptFile)) throw Error('Absolute promptFile required');
  if (typeof sessionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) throw Error('Grok sessionId must be a UUID');
  const model = requireText(profile?.model, 'model');
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+\-]*$/.test(model)) throw Error('Invalid Grok model');
  const sandbox = permissions.sandbox === 'custom' ? sandboxProfile : permissions.sandbox;
  if (permissions.sandbox === 'custom' && (typeof sandbox !== 'string' || !/^arc-bridge-[0-9a-f]{8}$/.test(sandbox))) throw Error('Invalid Grok sandbox profile');
  return ['--prompt-file', promptFile, '--output-format', GROK_CONTRACT.outputFormat, '-m', model, '--session-id', sessionId,
    '--permission-mode', permissions.permissionMode, '--sandbox', sandbox,
    ...permissions.deny.flatMap((rule:string) => ['--deny', rule]), ...GROK_CONTRACT.isolationArgs];
}
