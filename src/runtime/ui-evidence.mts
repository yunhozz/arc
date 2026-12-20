export type UiSurface = 'web' | 'app' | 'terminal' | 'none';
export type UiRole = 'arc_implementer' | 'arc_tester';
export type UiMaterialId = 'ui-ux-pro-max' | 'agent-browser';
export type UiEvidence = {version: 1; materials: Record<string, object>};
export type LeaseUi = null | {surfaces: UiSurface[]; evidence: UiEvidence | null};
export type UiProblem = {field: string; problem: string; expected: string};

type EvidenceObject = Record<string, unknown>;
type StatusKeys = Record<string, readonly string[]>;

const surfaceOrder: UiSurface[] = ['web', 'app', 'terminal', 'none'];
const ux = 'ui-ux-pro-max';
const browser = 'agent-browser';
const materials: UiMaterialId[] = [ux, browser];
const verdicts = ['proven', 'unmet', 'unverified'];
const blocked = ['environment_blocked'];
const browserReasons = ['program_missing', 'browser_missing', ...blocked];
const startMarker = '<!-- arc-ui-evidence:start -->';
const endMarker = '<!-- arc-ui-evidence:end -->';

export const UI_EVIDENCE_EXAMPLES = {
  query: 'analytics dashboard --design-system',
  applied: {rule: 'color-accessible-pairs', change: 'Raised muted text contrast in the status table'},
  check: {item: 'Visible keyboard focus', verdict: 'proven', evidence: 'evidence/focus.png'},
  view: {target: '/settings', viewport: '1280x800', verdict: 'proven', evidence: 'evidence/settings.png'},
} as const;

function matchesExample(value: unknown, example: string | EvidenceObject): boolean {
  if (typeof example === 'string') return value === example;
  const entries = Object.entries(example);
  return isObject(value) && Reflect.ownKeys(value).length === entries.length &&
    entries.every(([key, expected]) => Object.hasOwn(value, key) && value[key] === expected);
}

export const isUiRole: (role: unknown) => role is UiRole =
  (role): role is UiRole => role === 'arc_implementer' || role === 'arc_tester';

export function normalizeUiSurfaces(value: unknown): UiSurface[] | null {
  try {
    if (!Array.isArray(value) || value.length === 0 || value.length > surfaceOrder.length) return null;
    const seen = new Set<UiSurface>();
    for (const surface of value) {
      if (!surfaceOrder.includes(surface) || seen.has(surface)) return null;
      seen.add(surface);
    }
    if (seen.has('none') && seen.size !== 1) return null;
    return surfaceOrder.filter(surface => seen.has(surface));
  } catch {
    return null;
  }
}

export function testerWithoutUi(role: unknown, input: object): boolean {
  if (role !== 'arc_tester') return false;
  try {
    const {mode} = input as EvidenceObject;
    if (mode === 'task' || mode === 'baseline') return !Object.hasOwn(input, 'finalScope');
    return mode === 'final' && (input as EvidenceObject).finalScope === 'shard';
  } catch {
    return false;
  }
}

export function uiSurfaceProblems(role: unknown, input: object): UiProblem[] {
  try {
    const present = Object.hasOwn(input, 'uiSurfaces');
    if (!isUiRole(role)) {
      return present ? [{field: 'uiSurfaces', problem: 'not_allowed', expected: 'arc_implementer or arc_tester only'}] : [];
    }
    if (!present) return [{field: 'uiSurfaces', problem: 'missing', expected: 'required for arc_implementer and arc_tester'}];
    const surfaces = normalizeUiSurfaces((input as EvidenceObject).uiSurfaces);
    if (surfaces) {
      if (surfaces[0] !== 'none' && testerWithoutUi(role, input)) {
        return [{field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] unless mode is final with finalScope initial or recheck'}];
      }
      return [];
    }
  } catch {
    // Unreadable input has no valid surface declaration.
  }
  return [{field: 'uiSurfaces', problem: 'invalid_value', expected: '["none"] or unique values of web, app, terminal'}];
}

export function requiredUiMaterials(role: UiRole, surfaces: UiSurface[]): UiMaterialId[] {
  const normalized = normalizeUiSurfaces(surfaces);
  if (!normalized || normalized[0] === 'none') return [];
  return role === 'arc_tester' && normalized.includes('web') ? [ux, browser] : [ux];
}

function isObject(value: unknown): value is EvidenceObject {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function uiEvidenceProblems(options: {role: UiRole; surfaces: UiSurface[]; evidence: unknown}): UiProblem[] {
  const problems: UiProblem[] = [];
  const add = (field: string, problem: string, expected: string) => problems.push({field, problem, expected});

  function checkKeys(value: EvidenceObject, field: string, required: readonly string[], known = required) {
    for (const key of required) {
      if (!Object.hasOwn(value, key)) add(`${field}.${key}`, 'missing', 'required key');
    }
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key === 'string' && required.includes(key)) continue;
      const label = typeof key === 'string' && known.includes(key) ? key : '<unrecognized key>';
      add(`${field}.${label}`, 'not_allowed', required.join(', ') || 'no keys');
    }
  }

  function object(value: unknown, field: string): value is EvidenceObject {
    if (isObject(value)) return true;
    add(field, 'invalid_value', 'object');
    return false;
  }

  function present(value: EvidenceObject, field: string, key: string, check: (input: unknown, path: string) => void) {
    if (Object.hasOwn(value, key)) check(value[key], `${field}.${key}`);
  }

  function text(value: unknown, field: string) {
    const expected = '1 to 500 characters without control characters and with non-whitespace content';
    if (typeof value !== 'string') add(field, 'invalid_value', expected);
    else if (!value.length || [...value].length > 500) add(field, 'out_of_range', expected);
    else if (!value.trim() || /\p{Cc}/u.test(value)) add(field, 'invalid_value', expected);
  }

  function oneOf(values: string[]) {
    return (value: unknown, field: string) => {
      if (typeof value !== 'string' || !values.includes(value)) add(field, 'invalid_value', values.join(' or '));
    };
  }

  function viewport(value: unknown, field: string) {
    if (typeof value !== 'string' || !/^[1-9][0-9]{1,4}x[1-9][0-9]{1,4}$(?![\s\S])/.test(value)) {
      add(field, 'invalid_value', 'widthxheight, each 2 to 5 digits without a leading zero');
    }
  }

  function list(max: number, item: (input: unknown, field: string) => void, example: string | EvidenceObject) {
    return (value: unknown, field: string) => {
      const expected = `array of 1 to ${max} entries`;
      if (!Array.isArray(value)) {
        add(field, 'invalid_value', expected);
        return;
      }
      if (!value.length || value.length > max) add(field, 'out_of_range', expected);
      for (let index = 0; index < value.length; index++) {
        const entry = value[index];
        const entryField = `${field}[${index}]`;
        if (matchesExample(entry, example)) add(entryField, 'invalid_value', 'evidence from the task');
        else item(entry, entryField);
      }
    };
  }

  function record(checks: Record<string, (input: unknown, field: string) => void>) {
    return (value: unknown, field: string) => {
      if (!object(value, field)) return;
      checkKeys(value, field, Object.keys(checks));
      for (const [key, check] of Object.entries(checks)) present(value, field, key, check);
    };
  }

  function status(value: EvidenceObject, field: string, variants: StatusKeys): string | null {
    const allowed = Object.keys(variants);
    const current = value.status;
    if (Object.hasOwn(value, 'status') && typeof current === 'string' && Object.hasOwn(variants, current)) {
      checkKeys(value, field, ['status', ...variants[current]], ['status', ...Object.values(variants).flat()]);
      return current;
    }
    // Without a valid discriminant, accept the union of known keys and report the status itself.
    const known = ['status', ...Object.values(variants).flat()];
    checkKeys(value, field, ['status', ...Object.keys(value).filter(key => key !== 'status' && known.includes(key))]);
    if (Object.hasOwn(value, 'status')) add(`${field}.status`, 'not_allowed', allowed.join(' or '));
    return null;
  }

  function search(value: unknown, field: string, terminalOnly: boolean) {
    if (!object(value, field)) return;
    const current = status(value, field, {used: ['queries'], unavailable: ['reason', 'detail'], not_required: ['detail']});
    if (current === 'used') present(value, field, 'queries', list(8, text, UI_EVIDENCE_EXAMPLES.query));
    if (current === 'unavailable') present(value, field, 'reason', oneOf(['python_missing', ...blocked]));
    if (current === 'not_required' && !terminalOnly) add(`${field}.status`, 'not_allowed', 'not_required only for ["terminal"]');
    if (current === 'unavailable' || current === 'not_required') present(value, field, 'detail', text);
  }

  function uxEvidence(value: unknown, field: string, role: UiRole, terminalOnly: boolean) {
    if (!object(value, field)) return;
    const used = role === 'arc_implementer' ? ['search', 'applied'] : ['checks'];
    const current = status(value, field, {used, unavailable: ['reason', 'detail']});
    if (current === 'unavailable') {
      present(value, field, 'reason', oneOf(blocked));
      present(value, field, 'detail', text);
    } else if (current === 'used' && role === 'arc_implementer') {
      present(value, field, 'search', (entry, path) => search(entry, path, terminalOnly));
      present(value, field, 'applied', list(16, record({rule: text, change: text}), UI_EVIDENCE_EXAMPLES.applied));
    } else if (current === 'used') {
      present(value, field, 'checks', list(32, record({item: text, verdict: oneOf(verdicts), evidence: text}), UI_EVIDENCE_EXAMPLES.check));
    }
  }

  function browserEvidence(value: unknown, field: string) {
    if (!object(value, field)) return;
    const current = status(value, field, {
      used: ['views'], substituted: ['tool', 'reason', 'detail', 'views'], unavailable: ['reason', 'detail'],
    });
    if (current === 'substituted') present(value, field, 'tool', text);
    if (current === 'substituted' || current === 'unavailable') {
      present(value, field, 'reason', oneOf(browserReasons));
      present(value, field, 'detail', text);
    }
    if (current === 'used' || current === 'substituted') {
      present(value, field, 'views', list(32, record({target: text, viewport, verdict: oneOf(verdicts), evidence: text}), UI_EVIDENCE_EXAMPLES.view));
    }
  }

  try {
    const {role, surfaces, evidence} = options;
    if (evidence === undefined) add('uiEvidence', 'missing', 'evidence object');
    else if (object(evidence, 'uiEvidence')) {
      checkKeys(evidence, 'uiEvidence', ['version', 'materials']);
      present(evidence, 'uiEvidence', 'version', (value, field) => {
        if (value !== 1) add(field, 'invalid_value', '1');
      });
      present(evidence, 'uiEvidence', 'materials', (value, field) => {
        if (!object(value, field)) return;
        const required = requiredUiMaterials(role, surfaces);
        checkKeys(value, field, required, materials);
        if (required.includes(ux)) present(value, field, ux, (entry, path) => uxEvidence(entry, path, role, surfaces.length === 1 && surfaces[0] === 'terminal'));
        if (required.includes(browser)) present(value, field, browser, browserEvidence);
      });
      if (Buffer.byteLength(JSON.stringify(evidence), 'utf8') > 16384) {
        add('uiEvidence', 'out_of_range', 'at most 16384 UTF-8 bytes');
      }
    }
  } catch {
    add('uiEvidence', 'invalid_value', 'JSON evidence object');
  }
  return problems;
}

export function parseUiEvidenceBlock(bytes: Buffer): {evidence: unknown; problems: UiProblem[]} {
  try {
    const offset = Math.max(0, bytes.length - 65536);
    const lines = bytes.subarray(offset).toString('utf8').split('\n').map(line => line.trimEnd());
    // The byte window may begin in the middle of a line.
    if (offset > 0 && bytes[offset - 1] !== 10) lines.shift();
    const end = lines.lastIndexOf(endMarker);
    const start = end > 0 ? lines.lastIndexOf(startMarker, end - 1) : -1;
    if (start < 0) return {evidence: null, problems: [{field: 'uiEvidence', problem: 'missing', expected: 'complete UI evidence block'}]};
    const body = lines.slice(start + 1, end).filter(line => line !== '');
    const first = body[0];
    if ((first === '```json' || first === '```') && body.at(-1) === '```') {
      body.pop();
      body.shift();
    }
    return {evidence: JSON.parse(body.join('\n')), problems: []};
  } catch {
    return {evidence: null, problems: [{field: 'uiEvidence', problem: 'invalid_value', expected: 'valid JSON'}]};
  }
}

export function validLeaseUi(role: string, state: string, ui: unknown): boolean {
  try {
    if (!isUiRole(role)) return ui === null;
    if (!isObject(ui) || Reflect.ownKeys(ui).length !== 2 || !Object.hasOwn(ui, 'surfaces') || !Object.hasOwn(ui, 'evidence')) return false;
    const input = ui.surfaces as UiSurface[];
    const surfaces = normalizeUiSurfaces(input);
    if (!surfaces || !surfaces.every((surface, index) => surface === input[index])) return false;
    if (surfaces[0] === 'none' || state !== 'completed') return ui.evidence === null;
    return uiEvidenceProblems({role, surfaces, evidence: ui.evidence}).length === 0;
  } catch {
    return false;
  }
}

export function uiSurfacesOf(lease: Record<string, any>): UiSurface[] | null {
  try {
    const surfaces = lease.version === 5 ? normalizeUiSurfaces(lease.ui?.surfaces) : null;
    return surfaces?.[0] === 'none' ? null : surfaces;
  } catch {
    return null;
  }
}
