import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { inspectPath } from './scope.mjs';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const oid = (value) => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const hash = (bytes) => 'sha256:' + crypto.createHash('sha256').update(bytes).digest('hex');
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const text = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const gitPath = (value) => typeof value === 'string' && value.length > 0 && !/[\\\x00\r\n:]/.test(value) && !value.startsWith('/') && !value.split('/').some(p => !p || p === '.' || p === '..');
const absolute = (value) => typeof value === 'string' && path.isAbsolute(value) && path.normalize(value) === value;
const unique = (values) => new Set(values).size === values.length;
const samePaths = (a, b) => Array.isArray(a) && Array.isArray(b) && unique(a) && unique(b) && equal([...a].sort(), [...b].sort());
function paths(bytes) {
    const output = text(bytes);
    if (!output)
        return [];
    if (!output.endsWith('\0'))
        throw Error('Incomplete Git path output');
    const result = output.slice(0, -1).split('\0');
    if (!result.every(gitPath) || !unique(result))
        throw Error('Invalid Git paths');
    return result;
}
/** The default transport is read-only, bounded and shell-free. Inherited Git
 * overrides and optional locks are disabled; no caller environment is accepted. */
function defaultRunner({ args, cwd }) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_')));
    Object.assign(env, { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null', GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' });
    return spawnSync('git', ['--no-pager', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', ...args], { cwd, env, encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 10000, windowsHide: true });
}
/** Construct Git tree object IDs in memory from the complete stage-0 index.
 * No write-tree/hash-object -w or other repository mutation is needed. */
function indexTree(bytes, objectLength) {
    const entries = text(bytes);
    if (entries && !entries.endsWith('\0'))
        throw Error('Incomplete index');
    const root = new Map();
    for (const entry of entries ? entries.slice(0, -1).split('\0') : []) {
        const match = /^(100644|100755|120000|160000) ([a-f0-9]+) ([0-3])\t([\s\S]+)$/.exec(entry);
        if (!match || match[3] !== '0' || !oid(match[2]) || match[2].length !== objectLength || !gitPath(match[4]))
            throw Error('Invalid or unmerged index');
        const parts = match[4].split('/');
        let directory = root;
        for (const part of parts.slice(0, -1)) {
            if (directory.has(part) && !(directory.get(part) instanceof Map))
                throw Error('Index path collision');
            if (!directory.has(part))
                directory.set(part, new Map());
            directory = directory.get(part);
        }
        const name = parts.at(-1);
        if (directory.has(name))
            throw Error('Duplicate index path');
        directory.set(name, { mode: match[1], object: match[2] });
    }
    const algorithm = objectLength === 64 ? 'sha256' : 'sha1';
    const tree = (directory) => {
        const rows = [...directory].map(([name, value]) => ({ name, directory: value instanceof Map, value }));
        rows.sort((a, b) => Buffer.compare(Buffer.from(a.name + (a.directory ? '/' : '')), Buffer.from(b.name + (b.directory ? '/' : ''))));
        const body = Buffer.concat(rows.map(row => Buffer.concat([Buffer.from(`${row.directory ? '40000' : row.value.mode} ${row.name}\0`), Buffer.from(row.directory ? tree(row.value) : row.value.object, 'hex')])));
        return crypto.createHash(algorithm).update(Buffer.from(`tree ${body.length}\0`)).update(body).digest('hex');
    };
    return tree(root);
}
function documentInput(documents, target) {
    if (!Array.isArray(documents))
        throw Error('Documents must be an array');
    for (const d of documents) {
        if (!d || !['spec', 'plan', 'design'].includes(d.kind) || !gitPath(d.gitPath) || !absolute(d.path) || d.path !== path.join(target.realpath, ...d.gitPath.split('/')) || !/^sha256:[a-f0-9]{64}$/.test(d.contentHash) || typeof d.approvalRef !== 'string' || !d.approvalRef || (d.commit !== undefined && !oid(d.commit)))
            throw Error('Invalid approved document');
    }
    if (!unique(documents.map(d => d.gitPath)) || !unique(documents.map(d => d.kind)))
        throw Error('Duplicate document');
    const commits = new Set(documents.map(d => d.commit));
    if (commits.size > 1)
        throw Error('Documents must share a single commit');
}
/** Read actual objects/index and compare approved documents. gitRunner is a
 * trusted transport injection for tests/providers, never a tool argument. */
export async function readGitEvidence({ target, documents = [], gitRunner = defaultRunner, env, ...options } = {}) {
    if (!target || !absolute(target.realpath) || !absolute(target.gitCommonDir) || !oid(target.head) || !(target.branch === null || typeof target.branch === 'string' && target.branch) || typeof gitRunner !== 'function' || env !== undefined && (!env || Object.keys(env).length) || Object.keys(options).length)
        throw Error('Invalid Git evidence target or overrides');
    documentInput(documents, target);
    const run = async (args) => {
        const result = await gitRunner({ args, cwd: target.realpath });
        if (!result || result.status !== 0 || result.error || !(typeof result.stdout === 'string' || Buffer.isBuffer(result.stdout)))
            throw Error('Git evidence query failed: ' + args[0]);
        return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
    };
    const line = async (args) => { const output = text(await run(args)); if (!output.endsWith('\n') || output.slice(0, -1).includes('\n'))
        throw Error('Invalid Git scalar output'); return output.slice(0, -1); };
    const observeTarget = async () => {
        const realpath = await line(['rev-parse', '--show-toplevel']);
        const gitCommonDir = await line(['rev-parse', '--path-format=absolute', '--git-common-dir']);
        const head = await line(['rev-parse', 'HEAD']);
        // Detached HEAD is deliberately represented as null, never silently rebound.
        let branch;
        if (target.branch === null) {
            const r = await gitRunner({ args: ['symbolic-ref', '--quiet', '--short', 'HEAD'], cwd: target.realpath });
            if (r?.status !== 1 || r.error)
                throw Error('Expected detached HEAD');
            branch = null;
        }
        else
            branch = await line(['symbolic-ref', '--quiet', '--short', 'HEAD']);
        if (realpath !== target.realpath || gitCommonDir !== target.gitCommonDir || head !== target.head || branch !== target.branch)
            throw Error('Git target or HEAD drift');
        return { ...target, realpath, gitCommonDir, head, branch };
    };
    const observedTarget = await observeTarget();
    const index = await run(['ls-files', '--stage', '-z']);
    const stagedPaths = paths(await run(['diff', '--cached', '--name-only', '-z', '--']));
    const diff = await run(['diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--']);
    const workingPaths = paths(await run(['diff', '--name-only', '-z', '--no-ext-diff', '--no-textconv', '--']));
    const untrackedPaths = paths(await run(['ls-files', '--others', '--exclude-standard', '-z']));
    const observedDocuments = [];
    let docsCommit;
    if (documents.length) {
        const commit = documents[0].commit;
        if (commit) {
            const metadata = text(await run(['show', '--no-patch', '--format=%P%n%T', commit])).trimEnd().split('\n');
            if (metadata.length !== 2 || !oid(metadata[0]) || !oid(metadata[1]))
                throw Error('Expected a single-parent document commit');
            await run(['merge-base', '--is-ancestor', commit, target.head]);
            const committedPaths = paths(await run(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', commit, '--']));
            if (!samePaths(committedPaths, documents.map(d => d.gitPath)))
                throw Error('Document commit must contain the exact approved document set');
            const rows = pathsForTree(await run(['ls-tree', '-r', '-z', commit, '--', ...documents.map(d => d.gitPath)]));
            if (!samePaths(rows.map(row => row.path), documents.map(d => d.gitPath)) || rows.some(row => !['100644', '100755'].includes(row.mode) || row.type !== 'blob'))
                throw Error('Documents must be regular committed files');
            docsCommit = { commit, parent: metadata[0], tree: metadata[1], paths: committedPaths, documents: structuredClone(documents) };
        }
        const stagedModes = new Map(text(index).split('\0').filter(Boolean).map(entry => { const m = /^(\d+) [a-f0-9]+ 0\t([\s\S]+)$/.exec(entry); return m ? [m[2], m[1]] : []; }));
        for (const d of documents) {
            if (!commit && !['100644', '100755'].includes(stagedModes.get(d.gitPath)))
                throw Error('Documents must be regular staged files');
            const bytes = await run(['show', `${commit ?? ''}:${d.gitPath}`]);
            const observedHash = hash(bytes);
            if (observedHash !== d.contentHash)
                throw Error('Approved document hash mismatch');
            observedDocuments.push({ ...d, observedHash });
        }
    }
    // Reading a concurrent index twice is conservative: never publish a mixed
    // snapshot or infer completion after the target changed during observation.
    if (!(await run(['ls-files', '--stage', '-z'])).equals(index) || !(await run(['diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--'])).equals(diff))
        throw Error('Index changed during Git observation');
    await observeTarget();
    return { target: observedTarget, indexTree: indexTree(index, target.head.length), stagedPaths, stagedFingerprint: hash(diff), workingPaths, untrackedPaths, documents: observedDocuments, ...(docsCommit ? { docsCommit } : {}) };
}
function pathsForTree(bytes) {
    const output = text(bytes);
    if (!output || !output.endsWith('\0'))
        throw Error('Invalid document tree');
    return output.slice(0, -1).split('\0').map(entry => { const match = /^(\d+) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry); if (!match || !oid(match[3]) || !gitPath(match[4]))
        throw Error('Invalid document tree entry'); return { mode: match[1], type: match[2], object: match[3], path: match[4] }; });
}
export function progressRecordsOnly(approved, current, { retired = [] } = {}) {
    let approvedLines, currentLines;
    const key = (line) => line.trim().replace(/^([-*+] )\[[ xX]\]/, '$1[ ]');
    const retiredKeys = new Set();
    try {
        approvedLines = text(approved).split('\n');
        currentLines = text(current).split('\n');
        for (const bytes of retired) {
            for (const line of text(bytes).split('\n')) {
                const normalized = key(line);
                if (/[\p{L}\p{N}]/u.test(normalized))
                    retiredKeys.add(normalized);
            }
        }
    }
    catch {
        return false;
    }
    if (retiredKeys.size)
        for (const line of approvedLines)
            retiredKeys.delete(key(line));
    let index = 0;
    for (const line of approvedLines) {
        const checkbox = /^(\s*[-*+] )\[ \](.*)$/s.exec(line);
        let matched = false;
        while (index < currentLines.length) {
            const candidate = currentLines[index++];
            if (candidate === line || checkbox && (candidate === checkbox[1] + '[x]' + checkbox[2] || candidate === checkbox[1] + '[X]' + checkbox[2])) {
                matched = true;
                break;
            }
            if (retiredKeys.size && retiredKeys.has(key(candidate)))
                return false;
        }
        if (!matched)
            return false;
    }
    return !retiredKeys.size || !currentLines.slice(index).some(line => retiredKeys.has(key(line)));
}
export function validRevisionSlug(value) {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) && !value.includes('..');
}
export function validRevisionName(value) {
    return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,249}\.md$/.test(value) && !value.includes('..');
}
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
export async function readApprovedCopy(options) {
    try {
        const { gitCommonDir, copyPath, contentHash } = options;
        if (!absolute(gitCommonDir) || !absolute(copyPath))
            return { ok: false };
        const relative = path.relative(gitCommonDir, copyPath);
        const [arc, handoff, slug, revisions, name, ...extra] = relative.split(path.sep);
        if (arc !== 'arc' || handoff !== 'handoff' || !validRevisionSlug(slug) || revisions !== 'plan-revisions' || !validRevisionName(name) || extra.length)
            return { ok: false };
        await inspectPath(copyPath);
        const named = await fs.lstat(copyPath);
        if (!named.isFile())
            return { ok: false };
        const handle = await fs.open(copyPath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
            const before = await handle.stat();
            if (!sameFile(named, before))
                return { ok: false };
            const bytes = await handle.readFile();
            if (!sameFile(before, await handle.stat()))
                return { ok: false };
            await inspectPath(copyPath);
            if (!sameFile(before, await fs.lstat(copyPath)) || hash(bytes) !== contentHash)
                return { ok: false };
            text(bytes);
            return { ok: true, bytes };
        }
        finally {
            await handle.close();
        }
    }
    catch {
        return { ok: false };
    }
}
function planTreeEntries(bytes) {
    const output = text(bytes);
    if (!output)
        return [];
    if (!output.endsWith('\0'))
        throw Error('Incomplete plan document tree');
    return output.slice(0, -1).split('\0').map(entry => {
        const match = /^([0-7]{6}) (blob|tree|commit) ([a-f0-9]+)\t([\s\S]+)$/.exec(entry);
        if (!match || !oid(match[3]))
            throw Error('Invalid plan document tree entry');
        return { mode: match[1], type: match[2], path: match[4] };
    });
}
/** Observe approved plan documents using read-only Git queries and raw file bytes. */
export async function readPlanDocumentEvidence(options) {
    const { worktree, documents, gitRunner = defaultRunner } = options ?? {};
    const input = Array.isArray(documents) ? documents : [];
    const results = input.map(document => ({ path: document?.path, kind: document?.kind, status: 'git_failed' }));
    let head = null;
    const run = async (args) => {
        const result = await gitRunner({ args, cwd: worktree });
        if (result?.status !== 0 || result.error || !Buffer.isBuffer(result.stdout))
            throw Error('Plan document Git query failed: ' + args[0]);
        return result.stdout;
    };
    const readHead = async () => {
        const output = text(await run(['rev-parse', 'HEAD']));
        const object = output.slice(0, -1);
        if (!output.endsWith('\n') || !oid(object))
            throw Error('Invalid plan document HEAD');
        return object;
    };
    const readIndex = async () => hash(await run(['diff', '--cached', '--binary', '--no-ext-diff', '--no-textconv', '--']));
    const observeDocument = async ({ path: file, kind, approvedSha256, pendingSha256 }) => {
        const digest = /^sha256:[a-f0-9]{64}$/;
        if (!['spec', 'plan', 'design'].includes(kind) || typeof file !== 'string' || !file || file.length > 1024 || file.includes('\0') || file.startsWith('/') || /^[A-Za-z]:/.test(file) || file.replace(/\/$/, '').split('/').some(part => !part || part === '..') || (path.sep === '\\' && file.includes('\\')))
            throw Error('Invalid plan document path or kind');
        if (typeof approvedSha256 !== 'string' || !digest.test(approvedSha256) || (pendingSha256 !== undefined && (typeof pendingSha256 !== 'string' || !digest.test(pendingSha256))))
            throw Error('Invalid plan document hash');
        const treePath = path.posix.normalize(file).replace(/\/$/, '');
        const entries = planTreeEntries(await run(['ls-tree', '-z', 'HEAD', '--', file]));
        if (entries.length !== 1)
            return 'not_committed';
        const entry = entries[0];
        if (entry.path !== treePath)
            throw Error('Unexpected plan document tree path');
        if (!['100644', '100755'].includes(entry.mode) || entry.type !== 'blob')
            return 'not_committed';
        const staged = text(await run(['diff', '--cached', '--name-only', '-z', '--', file]));
        if (staged) {
            if (!staged.endsWith('\0') || staged.slice(0, -1).split('\0').some(name => name !== treePath && !name.startsWith(treePath + '/')))
                throw Error('Invalid staged plan document paths');
            return 'staged';
        }
        const headBytes = await run(['show', 'HEAD:' + file]);
        const headHash = hash(headBytes);
        if (headHash !== approvedSha256) {
            const history = text(await run(['rev-list', '--max-count=257', 'HEAD', '--', file]));
            const commits = history ? history.slice(0, -1).split('\n') : [];
            if (history && (!history.endsWith('\n') || commits.some(commit => !oid(commit) || commit.length !== head.length)))
                throw Error('Invalid plan document history');
            if (commits.length >= 257)
                return 'approved_not_found';
            let approvedBytes;
            for (const commit of commits) {
                const previous = planTreeEntries(await run(['ls-tree', '-z', commit, '--', file]));
                if (!previous.length)
                    continue;
                if (previous.length !== 1 || previous[0].path !== treePath)
                    throw Error('Unexpected historical plan document tree');
                const bytes = await run(['show', `${commit}:${file}`]);
                if (hash(bytes) === approvedSha256) {
                    approvedBytes = bytes;
                    break;
                }
            }
            if (approvedBytes === undefined)
                return 'approved_not_found';
            if (!progressRecordsOnly(approvedBytes, headBytes))
                return 'not_progress_only';
        }
        let workingHash;
        try {
            const workingFile = path.join(worktree, file);
            await inspectPath(workingFile);
            workingHash = hash(await fs.readFile(workingFile));
        }
        catch {
            return 'working_tree_changed';
        }
        if (workingHash === headHash)
            return 'ok';
        return workingHash === pendingSha256 ? 'pending' : 'working_tree_changed';
    };
    try {
        if (!absolute(worktree))
            throw Error('Invalid plan document worktree');
        head = await readHead();
        const index = await readIndex();
        for (const [i, document] of input.entries())
            results[i].status = await observeDocument(document);
        const finalHead = await readHead();
        const finalIndex = await readIndex();
        if (finalHead !== head || finalIndex !== index)
            throw Error('Git changed during plan document observation');
    }
    catch {
        for (const result of results)
            result.status = 'git_failed';
    }
    return { head, documents: results };
}
async function readRetiredCopies(gitCommonDir, copies) {
    const retired = [];
    for (const { copyPath, contentHash } of copies) {
        const { ok, bytes } = await readApprovedCopy({ gitCommonDir, copyPath, contentHash });
        if (ok)
            retired.push(bytes);
    }
    return retired;
}
/** Assignment observation additionally compares regular current files to Git objects.
 * No Git facts or transport override are accepted from workflow command JSON. */
export async function readAssignmentGitEvidence({ target, documents, revisions = [] }) {
    const evidence = await readGitEvidence({ target, documents });
    const baseline = structuredClone(evidence), changed = [];
    const byPath = new Map(revisions.map(revision => [revision.gitPath, revision]));
    for (const document of evidence.documents) {
        await inspectPath(document.path);
        const bytes = await fs.readFile(document.path);
        document.currentHash = hash(bytes);
        const revision = byPath.get(document.gitPath);
        if (revision || evidence.docsCommit && document.currentHash !== document.contentHash)
            changed.push({ document, bytes, revision });
    }
    if (!changed.length)
        return evidence;
    const run = async (args) => {
        const result = await defaultRunner({ args, cwd: target.realpath });
        if (result?.status !== 0 || result.error || !Buffer.isBuffer(result.stdout))
            throw Error('Git evidence query failed: ' + args[0]);
        return result.stdout;
    };
    const { commit } = evidence.docsCommit;
    const history = text(await run(['rev-list', '--parents', '--max-count=257', commit + '..' + target.head]));
    if (history && !history.endsWith('\n'))
        throw Error('Invalid Git commit history');
    const commits = history ? history.slice(0, -1).split('\n').map(line => line.split(' ')) : [];
    if (commits.length >= 257)
        throw Error('Too many commits since the approved document commit');
    if (commits.some(row => !row.every(oid)))
        throw Error('Invalid Git commit history');
    const selectedPaths = changed.map(({ document }) => document.gitPath);
    const trees = new Map();
    for (const object of new Set([...commits.flat(), target.head])) {
        const output = await run(['ls-tree', '-z', object, '--', ...selectedPaths]);
        const rows = output.length ? pathsForTree(output) : [];
        if (rows.some(row => !selectedPaths.includes(row.path)) || !unique(rows.map(row => row.path)))
            throw Error('Invalid document tree paths');
        trees.set(object, new Map(rows.map(({ path, mode, type, object }) => [path, `${mode} ${type} ${object}`])));
    }
    for (const { document, bytes, revision } of changed) {
        const file = document.gitPath;
        document.touchingCommits = commits.filter(([object, ...parents]) => {
            const entry = trees.get(object).get(file);
            return parents.length ? parents.some(parent => trees.get(parent).get(file) !== entry) : entry !== undefined;
        }).map(([object]) => object);
        document.headHash = trees.get(target.head).has(file) ? hash(await run(['show', target.head + ':' + file])) : null;
        if (revision) {
            const { copyPath, contentHash, retiredCopies = [] } = revision;
            const blob = await run(['show', commit + ':' + file]);
            if (hash(blob) !== document.contentHash)
                throw Error('Approved document hash mismatch');
            const { ok, bytes: approved } = await readApprovedCopy({ gitCommonDir: target.gitCommonDir, copyPath, contentHash });
            const retired = [blob, ...await readRetiredCopies(target.gitCommonDir, retiredCopies)];
            document.copyValid = ok;
            document.progressOnly = ok && progressRecordsOnly(approved, bytes, { retired });
            continue;
        }
        const approved = await run(['show', commit + ':' + file]);
        if (hash(approved) !== document.contentHash)
            throw Error('Approved document hash mismatch');
        document.progressOnly = progressRecordsOnly(approved, bytes);
    }
    if (!equal(baseline, await readGitEvidence({ target, documents })))
        throw Error('Git changed during assignment observation');
    return evidence;
}
/** Cooperative observations come only from local read-only Git queries. */
export async function readCooperativeCommitGitEvidence({ target, commit, gitRunner = defaultRunner, documents = [] }) {
    if (commit !== undefined && !oid(commit))
        throw Error('Invalid commit object ID');
    const evidence = await readGitEvidence({ target, gitRunner });
    if (commit === undefined && !documents.length)
        return evidence;
    const run = async (args) => { const r = await gitRunner({ args, cwd: target.realpath }); if (r?.status !== 0 || r.error || !(Buffer.isBuffer(r.stdout) || typeof r.stdout === 'string'))
        throw Error('Commit evidence query failed'); return Buffer.from(r.stdout); };
    const objectHash = async (object, file) => {
        const output = await run(['ls-tree', '-z', object, '--', file]);
        if (!output.length)
            return null;
        const rows = pathsForTree(output);
        if (rows.length !== 1 || rows[0].path !== file)
            throw Error('Invalid document tree paths');
        return hash(await run(['show', object + ':' + file]));
    };
    const observations = {};
    if (!documents.every(document => gitPath(document?.gitPath)))
        throw Error('Invalid approved document path');
    if (commit === undefined) {
        const index = await run(['ls-files', '--stage', '-z']);
        if (indexTree(index, target.head.length) !== evidence.indexTree)
            throw Error('Git changed during commit observation');
        const modes = new Map(text(index).split('\0').filter(Boolean).map(entry => {
            const tab = entry.indexOf('\t');
            return [entry.slice(tab + 1), entry.slice(0, 6)];
        }));
        observations.indexDocuments = [];
        for (const document of documents) {
            const { gitPath: file, copyPath, approvedHash } = document;
            const mode = modes.get(file);
            const regular = mode === '100644' || mode === '100755';
            const staged = mode === undefined ? null : await run(['show', ':' + file]);
            const headHash = await objectHash(target.head, file);
            let original, progressOptions;
            if (copyPath !== null) {
                if (!oid(document.commit))
                    throw Error('Invalid document commit');
                const blob = await run(['show', document.commit + ':' + file]);
                if (hash(blob) !== document.originalHash)
                    throw Error('Approved document hash mismatch');
                original = await readApprovedCopy({ gitCommonDir: target.gitCommonDir, copyPath, contentHash: approvedHash });
                const retiredCopies = await readRetiredCopies(target.gitCommonDir, document.retiredCopies ?? []);
                progressOptions = { retired: [blob, ...retiredCopies] };
            }
            else {
                if (!oid(document.commit))
                    throw Error('Invalid document commit');
                const bytes = await run(['show', document.commit + ':' + file]);
                if (hash(bytes) !== approvedHash)
                    throw Error('Approved document hash mismatch');
                original = { ok: true, bytes };
            }
            observations.indexDocuments.push({
                gitPath: file, regular, stagedHash: staged === null ? null : hash(staged), headHash,
                copyValid: original.ok, progressOnly: original.ok && regular && progressRecordsOnly(original.bytes, staged, progressOptions),
            });
        }
    }
    else {
        const metadata = text(await run(['show', '--no-patch', '--format=%H%n%P%n%T', commit])).trimEnd().split('\n');
        if (metadata.length !== 3 || metadata[0] !== commit || !metadata.every(oid))
            throw Error('Expected exact single-parent commit');
        const committedPaths = paths(await run(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', commit, '--']));
        observations.commit = { commit, parent: metadata[1], tree: metadata[2], paths: committedPaths, head: target.head };
        if (documents.length) {
            observations.committedDocuments = [];
            for (const { gitPath: file } of documents) {
                observations.committedDocuments.push({ gitPath: file, contentHash: await objectHash(commit, file) });
            }
        }
    }
    // Reobserve both HEAD and index after the extra queries.
    const after = await readGitEvidence({ target, gitRunner });
    if (!equal(evidence, after))
        throw Error('Git changed during commit observation');
    return { ...evidence, ...observations };
}
const validGitPaths = (values) => Array.isArray(values) && values.every(gitPath) && unique(values);
const within = (base, file) => { const relative = path.relative(base, file); return relative === '' || !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep); };
/** Provenance-neutral Git checks shared by trusted and cooperative callers.
 * The caller must establish role, approval and acceptance separately. */
export function validateGitPreflight({ target, descriptor: d, scope, gitEvidence: g }) {
    if (!g || !equal(g.target, target) || !oid(d?.parent) || d.parent !== target.head || !oid(d.indexTree) || !/^sha256:[a-f0-9]{64}$/.test(d.fingerprint) || !validGitPaths(d.paths) || !d.paths.length || g.indexTree !== d.indexTree || g.stagedFingerprint !== d.fingerprint || !samePaths(g.stagedPaths, d.paths) || !validGitPaths(g.workingPaths) || !validGitPaths(g.untrackedPaths))
        return 'Actual Git target index diff and exact paths required';
    if (d.paths.some((file) => !scope.some(base => within(base, path.join(target.realpath, ...file.split('/'))))))
        return 'Commit contains another task or unrelated changes';
    if ([...g.workingPaths, ...g.untrackedPaths].some(file => scope.some(base => within(base, path.join(target.realpath, ...file.split('/'))))))
        return 'Unstaged or untracked task changes invalidate acceptance';
    return null;
}
export function validateGitCommitResult({ target, expected, result, scope }) {
    if (!result || !oid(result.commit) || result.commit === expected.parent || result.commit.length !== expected.parent.length || result.parent !== expected.parent || result.tree !== expected.tree || !samePaths(result.paths, expected.paths) || result.head !== result.commit || !equal(result.target, { ...target, head: result.commit }) || !validGitPaths(result.remainingPaths))
        return 'Commit result unavailable or differs from expected parent tree paths and HEAD';
    if (result.remainingPaths.some((file) => scope.some(base => within(base, path.join(target.realpath, ...file.split('/'))))))
        return 'Committed task still has remaining changes';
    if (expected.remainingPaths !== undefined && !samePaths(result.remainingPaths, expected.remainingPaths))
        return 'Remaining changes differ from preflight observation';
    return null;
}
