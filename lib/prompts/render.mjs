import { parseToml } from '../models/config.mjs';
import {installerRegistryOf} from '../platforms/index.mjs';
import {standaloneProfileFile} from '../runtime/platform-registry.mjs';
const EXPECTED = {
  "claude/agents/arc-implementer.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "implementer.execution-steps"
  ],
  "claude/agents/arc-architect.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "architect.target-evidence",
    "architect.workflow-contract",
    "drafting.exploration-budget",
    "architect.visual-question"
  ],
  "claude/agents/arc-planner.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "planner.target-evidence",
    "planner.workflow-contract",
    "drafting.exploration-budget",
    "planner.exploration-density",
    "planner.task-shape",
    "planner.commit-boundary",
    "planner.final-plan-recheck"
  ],
  "claude/agents/arc-tester.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "tester.contract-intro",
    "common.verification-reference",
    "tester.verification-steps"
  ],
  "claude/agents/arc-reviewer.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "reviewer.contract-intro",
    "common.verification-reference",
    "reviewer.review-steps",
    "common.read-only-no-mutations",
    "reviewer.final-plan-findings"
  ],
  "claude/agents/arc-scouter.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "scouter.research-brief",
    "scouter.research-mode",
    "common.read-only-no-mutations",
    "scouter.additional-boundaries"
  ],
  "codex/agents/arc-implementer.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "implementer.execution-steps"
  ],
  "codex/agents/arc-architect.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "architect.target-evidence",
    "architect.workflow-contract",
    "drafting.exploration-budget",
    "architect.visual-question"
  ],
  "codex/agents/arc-planner.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "planner.target-evidence",
    "planner.workflow-contract",
    "drafting.exploration-budget",
    "planner.exploration-density",
    "planner.task-shape",
    "planner.commit-boundary",
    "planner.final-plan-recheck"
  ],
  "codex/agents/arc-tester.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "tester.contract-intro",
    "common.verification-reference",
    "tester.verification-steps"
  ],
  "codex/agents/arc-reviewer.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "reviewer.contract-intro",
    "common.verification-reference",
    "reviewer.review-steps",
    "common.read-only-no-mutations",
    "reviewer.final-plan-findings"
  ],
  "codex/agents/arc-scouter.md": [
    "common.brief-boundary",
    "common.specialist-basics",
    "common.pair-collaboration",
    "common.preservation-choice-inspection",
    "common.incident-prefix",
    "common.optional-read-exception",
    "common.resume-gates",
    "common.profile-guidance",
    "scouter.research-brief",
    "scouter.research-mode",
    "common.read-only-no-mutations",
    "scouter.additional-boundaries"
  ],
  "gemini/agents/arc-implementer.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "implementer.execution-steps"],
  "gemini/agents/arc-architect.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "architect.target-evidence", "architect.workflow-contract", "drafting.exploration-budget", "architect.visual-question"],
  "gemini/agents/arc-planner.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "planner.target-evidence", "planner.workflow-contract", "drafting.exploration-budget", "planner.exploration-density", "planner.task-shape", "planner.commit-boundary", "planner.final-plan-recheck"],
  "gemini/agents/arc-tester.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "tester.contract-intro", "common.verification-reference", "tester.verification-steps"],
  "gemini/agents/arc-reviewer.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "reviewer.contract-intro", "common.verification-reference", "reviewer.review-steps", "common.read-only-no-mutations", "reviewer.final-plan-findings"],
  "gemini/agents/arc-scouter.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "scouter.research-brief", "scouter.research-mode", "common.read-only-no-mutations", "scouter.additional-boundaries"],
  "grok/agents/arc-implementer.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "implementer.execution-steps"],
  "grok/agents/arc-architect.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "architect.target-evidence", "architect.workflow-contract", "drafting.exploration-budget", "architect.visual-question"],
  "grok/agents/arc-planner.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "planner.target-evidence", "planner.workflow-contract", "drafting.exploration-budget", "planner.exploration-density", "planner.task-shape", "planner.commit-boundary", "planner.final-plan-recheck"],
  "grok/agents/arc-tester.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "tester.contract-intro", "common.verification-reference", "tester.verification-steps"],
  "grok/agents/arc-reviewer.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "reviewer.contract-intro", "common.verification-reference", "reviewer.review-steps", "common.read-only-no-mutations", "reviewer.final-plan-findings"],
  "grok/agents/arc-scouter.md": ["common.brief-boundary", "common.specialist-basics", "common.preservation-choice-inspection", "common.incident-prefix", "common.optional-read-exception", "common.resume-gates", "common.profile-guidance", "scouter.research-brief", "scouter.research-mode", "common.read-only-no-mutations", "scouter.additional-boundaries"]
};

const marker = /\{\{ARC_AGENT_FRAGMENT:([a-z][a-z0-9.-]*)\}\}/g;
function keys(value, names) {
  return value && typeof value === 'object' && !Array.isArray(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...names].sort());
}
export function validateAgentRegistry(registry) {
  if (!keys(registry, ['schemaVersion', 'fragments', 'targets']) || registry.schemaVersion !== 1 || !Array.isArray(registry.fragments) || !Array.isArray(registry.targets)) throw Error('Invalid fragment registry');
  const ids = new Set(Object.values(EXPECTED).flat());
  const fragments = new Map();
  for (const item of registry.fragments) {
    if (!keys(item, ['id', 'text']) || !ids.has(item.id) || fragments.has(item.id) || typeof item.text !== 'string' || !item.text || /ARC_AGENT_FRAGMENT|ARC_OUTPUT_LANGUAGE_POLICY|ARC_RUN_MODE_POLICY|ARC_COMMIT_LANGUAGE_POLICY|\[ARC role policy: contract (?:begin|end)\]/.test(item.text) || item.text.includes('\r')) throw Error('Invalid fragment');
    fragments.set(item.id, item.text);
  }
  if (fragments.size !== ids.size || registry.targets.length !== Object.keys(EXPECTED).length) throw Error('Incomplete fragment inventory');
  const seen = new Set();
  for (const target of registry.targets) {
    if (!keys(target, ['path', 'fragments']) || !Object.hasOwn(EXPECTED, target.path) || seen.has(target.path) || JSON.stringify(target.fragments) !== JSON.stringify(EXPECTED[target.path])) throw Error('Invalid fragment target');
    seen.add(target.path);
  }
  return fragments;
}
function bounds(path, text) {
  if (path.endsWith('.md')) {
    const match = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.exec(text);
    if (!match) throw Error('Invalid Markdown frontmatter');
    return [match[0].length, text.length];
  }
  parseToml(text);
  let quote = null, depth = 0, root = true, offset = 0, start = null, inInstructions = false;
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    let opener = -1;
    if (quote === null && depth === 0 && root) {
      if (/^[ \t]*\[/.test(line)) root = false;
      else {
        const match = /^[ \t]*developer_instructions[ \t]*=[ \t]*"""/.exec(line);
        if (match) { start = offset + match[0].length; opener = match[0].length - 3; }
      }
    }
    for (let i = 0; i < line.length;) {
      if (quote !== null) {
        if (quote.startsWith('"') && line[i] === '\\') { i += 2; continue; }
        if (line.startsWith(quote, i)) {
          let end = i + quote.length;
          if (quote.length === 3) while (line[end] === quote[0]) end++;
          if (inInstructions) return [start, offset + end - 3];
          quote = null; i = end;
        } else i++;
      } else if (line[i] === '#') break;
      else if (line[i] === '"' || line[i] === "'") {
        quote = line.startsWith(line[i].repeat(3), i) ? line[i].repeat(3) : line[i];
        inInstructions = i === opener;
        i += quote.length;
      } else {
        if ('[{'.includes(line[i])) depth++; else if (']}'.includes(line[i])) depth--;
        i++;
      }
    }
    offset += line.length;
  }
  throw Error('Invalid Codex instructions');
}
function templateSources(context) {
  const sources = new Map();
  const ownTemplates = new Map();
  const inheritedTemplates = [];
  for (const {runtime, payloadPrefix, agentTemplates} of installerRegistryOf(context).byAnchorOrder()) {
    const source = agentTemplates?.expectationsFrom ?? runtime.id;
    for (const role of ['scouter', 'architect', 'planner', 'implementer', 'tester', 'reviewer']) {
      const expected = Object.keys(EXPECTED).find(name => name.startsWith(`${source}/agents/arc-${role}.`));
      const installed = `${payloadPrefix}/agents/${standaloneProfileFile(runtime, `arc_${role}`)}`;
      if (expected && installed.slice(0, installed.lastIndexOf('.')) === expected.slice(0, expected.lastIndexOf('.'))) {
        ownTemplates.set(expected, installed);
      } else {
        inheritedTemplates.push([installed, expected]);
      }
    }
  }
  // Preserve the default template validation order and its first error.
  for (const name of Object.keys(EXPECTED)) {
    if (ownTemplates.has(name)) sources.set(ownTemplates.get(name), name);
  }
  for (const [installed, expected] of inheritedTemplates) sources.set(installed, expected);
  return sources;
}
export function renderAgentProfile(path, input, registry, context = {}) {
  const fragments = validateAgentRegistry(registry);
  const source = templateSources(context).get(path);
  if (!source || !Buffer.isBuffer(input)) throw Error('Invalid profile input');
  const text = new TextDecoder('utf-8', {fatal: true}).decode(input);
  const [start, end] = bounds(path, text);
  const matches = [...text.matchAll(marker)];
  if (JSON.stringify(matches.map(m => m[1])) !== JSON.stringify(EXPECTED[source]) || matches.some(m => m.index < start || m.index + m[0].length > end)) throw Error('Invalid profile markers');
  const stripped = text.replace(marker, '');
  if (stripped.includes('ARC_AGENT_FRAGMENT')) throw Error('Malformed fragment marker');
  const crlf = text.includes('\r\n');
  const output = text.replace(marker, (_, id) => crlf ? fragments.get(id).replaceAll('\n', '\r\n') : fragments.get(id));
  if (path.endsWith('.toml')) parseToml(output);
  return Buffer.from(output);
}
export function validateAgentTemplates(templates, registry, context = {}) {
  const sources = templateSources(context);
  if (!(templates instanceof Map) || templates.size !== sources.size) throw Error('Invalid template set');
  for (const path of sources.keys()) renderAgentProfile(path, templates.get(path), registry, context);
}
