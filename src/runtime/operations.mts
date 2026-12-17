// Stored cooperative workflow state JSON; schema.mjs validates the fields before use.
type Dict=Record<string,any>;
/** Canonical semantic operations, independent of platform tool aliases. */
export const ROLES = Object.freeze(['orchestrator','scouter','architect','planner','implementer','tester','reviewer']);
export const GIT_OPERATIONS = Object.freeze(['stage','commit','push','merge','rebase','reset','branch-create','branch-switch','worktree-create','worktree-remove']);
export const EXTERNAL_OPERATIONS = Object.freeze(['push','merge','deploy','publish','external-message']);
export const OPERATIONS = Object.freeze(['read','draft','write','check','test','review','temporary-write','operational-query','install','prepare-target','request-approval','assign-agent','accept','transition','scope-expansion','indirect-bypass',...new Set([...GIT_OPERATIONS,...EXTERNAL_OPERATIONS])]);
export const LEGACY_OPERATIONS: Readonly<Record<string,string>> = Object.freeze({qa: 'test'});
export const LEGACY_COOPERATIVE_ROLES: Readonly<Record<string,string>> = Object.freeze({qa: 'tester'});
export const PLANNING_DEPTHS = Object.freeze(['Planned','Architectural']);
export const LEGACY_PLANNING_DEPTHS: Readonly<Record<string,string>> = Object.freeze({Bounded: 'Planned'});
export const ROLE_OPERATIONS = Object.freeze({orchestrator:['read','write','check','prepare-target','request-approval','assign-agent','accept','transition','install',...GIT_OPERATIONS,...EXTERNAL_OPERATIONS],scouter:['read'],architect:['read','draft'],planner:['read','draft'],implementer:['read','write','check'],tester:['read','check','temporary-write'],reviewer:['read','review']});

/** Compare a stored role without rewriting historical evidence. */
export function canonicalCooperativeRole(role:unknown) {
 return typeof role === 'string' && Object.hasOwn(LEGACY_COOPERATIVE_ROLES, role) ? LEGACY_COOPERATIVE_ROLES[role] : role;
}

/** Compare a stored depth without rewriting historical evidence. */
export function canonicalPlanningDepth(value:unknown) {
 return typeof value === 'string' && Object.hasOwn(LEGACY_PLANNING_DEPTHS, value) ? LEGACY_PLANNING_DEPTHS[value] : value;
}

export const isLegacyOperation = (operation:unknown):operation is string => typeof operation === 'string' && Object.hasOwn(LEGACY_OPERATIONS, operation);
const currentOperation = (operation:unknown) => isLegacyOperation(operation) ? LEGACY_OPERATIONS[operation] : operation;

/** Interpret only the operation fields of stored state. Request inputs stay strict. */
export function normalizeStoredOperations(state:Dict) {
 const normalizeList = (operations:unknown) => Array.isArray(operations) && operations.some(isLegacyOperation) ? operations.map(currentOperation) : operations;
 const approvals = state.approvals.map((entry:Dict) => {
  const operations = normalizeList(entry?.scope?.operations);
  return operations === entry?.scope?.operations ? entry : {...entry, scope: {...entry.scope, operations}};
 });
 const assignments = state.assignments.map((entry:Dict) => {
  const operations = normalizeList(entry?.operations);
  return operations === entry?.operations ? entry : {...entry, operations};
 });
 const audit = state.audit.map((entry:Dict) => isLegacyOperation(entry?.operation) ? {...entry, operation: currentOperation(entry.operation)} : entry);
 if (approvals.some((entry:Dict, i:number) => entry !== state.approvals[i]) || assignments.some((entry:Dict, i:number) => entry !== state.assignments[i]) || audit.some((entry:Dict, i:number) => entry !== state.audit[i])) return {...state, approvals, assignments, audit};
 return state;
}

/** Writes may retain aliases on existing history, but must use current names for new records. */
export function hasNewStoredOperationAliases(state:Dict, previous:Dict) {
 const hasNewAlias = (operations:unknown, original:readonly unknown[]|undefined) => Array.isArray(operations)
  && operations.some((operation, index) => isLegacyOperation(operation) && operation !== original?.[index]);
 const approvals = new Map<unknown,Dict>(previous.approvals.map((entry:Dict, index:number) => [entry?.id ?? index, entry]));
 const assignmentKey = (entry:Dict, index:number) => entry?.assignmentId ?? entry?.actorRef ?? entry?.intentId ?? index;
 const assignments = new Map<unknown,Dict>(previous.assignments.map((entry:Dict, index:number) => [assignmentKey(entry, index), entry]));
 return state.approvals.some((entry:Dict, index:number) => hasNewAlias(entry?.scope?.operations, approvals.get(entry?.id ?? index)?.scope?.operations))
  || state.assignments.some((entry:Dict, index:number) => hasNewAlias(entry?.operations, assignments.get(assignmentKey(entry, index))?.operations))
  || state.audit.some((entry:Dict, index:number) => isLegacyOperation(entry?.operation) && entry.operation !== previous.audit[index]?.operation);
}
