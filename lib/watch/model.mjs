export const WATCH_KINDS = Object.freeze(['session','settings','turn_start','turn_end','turn_failed','user','prompt','agent','reasoning','command','tool','tool_failed','file_change','file_create','file_delete','spawn','approval','dispatch','pair','error','other','notice']);
export const MESSAGE_KINDS = Object.freeze(['user','prompt','agent']);

export function classifyMessageKind(event) {
  return event.kind === 'user' && (event.parentId || event.dispatchId) ? 'prompt' : event.kind;
}
export const VERBOSE_KINDS = Object.freeze(['settings','turn_start','reasoning','other']);
export const ROLE_NAMES = Object.freeze(['scouter','architect','planner','implementer','tester','reviewer']);

export const WATCH_LIMITS = Object.freeze({
  filePollMs:500, discoveryMs:2000, worktreeRefreshMs:30000, holdMs:2000,
  holdCreatedWithinMs:10000, attachWindowMs:1800000, historyWindowMs:600000,
  idleDetachMs:1800000, maxFollowed:64, maxReadBytesPerTick:1048576,
  maxLineBytes:4194304, historyBytes:262144, maxRepos:32, claudeHeadBytes:1048576,
  claudeCwdWaitMs:10000, codexMetaBytes:4194304, lookbackDays:7,
  cwdProbeBytes:65536, maxKnown:512,
  jsonTextMax:1000, pairTextMax:400, pairFindingsMax:5, diffLinesMax:2000, wrapMinBody:20, toolCacheMax:512, defaultTail:20,
  pairReadFailureMax:3, pairFileBytesMax:4194304,
  worktreePickerMax:20,
  maxTail:1000, widthMin:40, widthMax:2000, ttyWidthMin:60, nonTtyWidth:200,
  gitTimeoutMs:10000, spinnerIdleMs:300000,
  shellScanDelayMs:1000, shellScanMinIntervalMs:3000, shellScansPerTick:2,
  shellScanMaxFiles:20000, shellScanTimeoutMs:5000, shellScanFailureMax:3,
  shellLstatBatch:256, shellClaimTtlMs:120000, gitMaxBufferBytes:16777216,
  shellFileBytesMax:1048576, shellKeptBytesMax:67108864, shellReadsAtOnce:16, shellCompareMs:200,
});

/**
 * Normalized event. Omit absent fields rather than assigning null.
 * Unknown dispatch platforms and watch notices omit platform; never infer it from hostPlatform.
 * @typedef {object} WatchEvent
 * @property {1} v
 * @property {string} ts Source timestamp, or observation time if absent.
 * @property {string} observedAt
 * @property {'codex'|'claude'} [platform]
 * @property {'session'|'subagent'|'bridge'|'dispatch'|'pair'|'watch'} source
 * @property {string} [origin]
 * @property {string} [sessionId]
 * @property {string} [parentId]
 * @property {number} [depth]
 * @property {string} label
 * @property {'scouter'|'architect'|'planner'|'implementer'|'tester'|'reviewer'|'orchestrator'} [role]
 * @property {string} [dispatchId]
 * @property {string} [workflowId]
 * @property {'session'|'settings'|'turn_start'|'turn_end'|'turn_failed'|'user'|'prompt'|'agent'|'reasoning'|'command'|'tool'|'tool_failed'|'file_change'|'file_create'|'file_delete'|'spawn'|'approval'|'dispatch'|'pair'|'error'|'other'|'notice'} kind
 * @property {string} [text] Sanitized, masked text; user/agent preserve newlines without a length cap. Other JSON text is capped at 1000 code points.
 * @property {boolean} [truncated]
 * @property {number} [exitCode]
 * @property {string} [tool]
 * @property {string[]} [paths] All reported paths, deduplicated; no fixed cap.
 * @property {(null|{added:number,removed:number})[]} [counts] Changed lines per entry of paths, null when unknown. Human output only, never JSON.
 * @property {boolean} [inferred] True for file events inferred from a Git file-list and lstat comparison.
 * @property {string} [model]
 * @property {string} [effort]
 * @property {string} [approval]
 * @property {string} [state]
 * @property {string[]} [reasons]
 * @property {string} [route]
 * @property {string} [hostPlatform]
 * @property {string} [cwd]
 * @property {string} [pairId]
 * @property {string} [pairKind]
 * @property {'opened'|'paused'|'resumed'|'ended'|'message'} [pairEvent]
 * @property {number} [seq]
 * @property {string} [from]
 * @property {string} [to]
 * @property {string} [messageKind]
 * @property {'pass'|'fail'} [result]
 * @property {string} [reason]
 * @property {string} [taskId]
 * @property {string[]} [lines] Human output only, never JSON.
 */
