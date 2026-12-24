import fs from 'node:fs/promises';
import path from 'node:path';

// Failure context: the lease plus the dispatch artifacts (supervisor records, logs, stderr), first 1500 chars each.
export async function describeDispatch(f, dispatchId, readLease) {
  const parts = [];
  try { parts.push('lease=' + JSON.stringify(await readLease(f.claudeHome, dispatchId))); } catch (error) { parts.push('lease unreadable: ' + error.message); }
  try {
    const directory = path.join(f.cwd, '.git/arc/workflows/wf-1/dispatches', dispatchId);
    for (const entry of await fs.readdir(directory, {recursive: true, withFileTypes: true})) {
      if (!entry.isFile() || !/\.(json|jsonl|log|txt|md)$/.test(entry.name)) continue;
      const file = path.join(entry.parentPath, entry.name);
      parts.push(`${path.relative(directory, file)}=${(await fs.readFile(file, 'utf8')).slice(0, 1500)}`);
    }
  } catch (error) { parts.push('artifacts unreadable: ' + error.message); }
  return parts.join('\n');
}
