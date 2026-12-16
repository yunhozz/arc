import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { isUtf8 } from 'node:buffer';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validRevisionName, validRevisionSlug } from './git-evidence.mjs';
import { inspectPath, observeCooperativeTarget, within } from './scope.mjs';
export async function writeHandoffRecord({ cwd, slug, content }) {
    if (typeof slug !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(slug) || slug.includes('..')) {
        return { decision: 'deny', reasonCode: 'invalid_slug', message: 'Invalid handoff record slug.' };
    }
    let gitCommonDir;
    let filename;
    let temporaryFile;
    try {
        if (typeof content !== 'string' || !content.length)
            throw Error('Expected nonempty handoff content.');
        ({ gitCommonDir } = await observeCooperativeTarget(cwd));
        const directory = path.join(gitCommonDir, 'arc', 'handoff');
        filename = path.join(directory, `${slug}.md`);
        if (!within(gitCommonDir, filename)) {
            return { decision: 'deny', reasonCode: 'path_outside_common_dir', message: 'Handoff record path must stay inside the Git common directory.' };
        }
        await inspectPath(filename, { missing: true });
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        await inspectPath(filename, { missing: true });
        let created = false;
        try {
            await fs.lstat(filename);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
            created = true;
        }
        const candidate = path.join(directory, `.handoff-${randomUUID()}.tmp`);
        const file = await fs.open(candidate, 'wx', 0o600);
        temporaryFile = candidate;
        try {
            await file.writeFile(content, 'utf8');
            await file.sync();
        }
        finally {
            await file.close();
        }
        await fs.rename(temporaryFile, filename);
        temporaryFile = undefined;
        return { decision: 'allow', path: filename, created };
    }
    catch (error) {
        if (gitCommonDir && error.symlinkPath && within(gitCommonDir, error.symlinkPath)) {
            const destination = await fs.readlink(error.symlinkPath).catch(() => null);
            if (destination !== null && !within(gitCommonDir, path.resolve(path.dirname(error.symlinkPath), destination))) {
                return { decision: 'deny', reasonCode: 'path_outside_common_dir', message: `Handoff record path must stay inside the Git common directory: ${filename}` };
            }
        }
        const failedPath = error.symlinkPath ?? filename;
        return { decision: 'hold', reasonCode: 'handoff_write_failed', message: failedPath ? `${failedPath}: ${error.message}` : error.message, fallback: 'inline' };
    }
    finally {
        if (temporaryFile)
            await fs.rm(temporaryFile, { force: true }).catch(() => { });
    }
}
async function readRevisionBytes(filename) {
    const file = await fs.open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        if (!(await file.stat()).isFile())
            throw Error('Expected a regular revision file.');
        return await file.readFile();
    }
    finally {
        await file.close();
    }
}
export async function saveRevisionCopy({ cwd, slug, sourcePath, contentHash, name }) {
    if (!validRevisionSlug(slug)) {
        return { decision: 'deny', reasonCode: 'invalid_slug', message: 'Invalid handoff record slug.' };
    }
    if (!validRevisionName(name)) {
        return { decision: 'deny', reasonCode: 'invalid_revision_name', message: 'Invalid approved revision name.' };
    }
    let gitCommonDir;
    let filename;
    try {
        const target = await observeCooperativeTarget(cwd);
        gitCommonDir = target.gitCommonDir;
        try {
            if (!within(target.realpath, sourcePath))
                throw Error('Source is outside the worktree.');
            await inspectPath(sourcePath);
        }
        catch {
            return { decision: 'deny', reasonCode: 'source_outside_workspace', message: 'Revision source must be a regular file inside the worktree without symlinks.' };
        }
        const bytes = await readRevisionBytes(sourcePath);
        if (`sha256:${createHash('sha256').update(bytes).digest('hex')}` !== contentHash) {
            return { decision: 'hold', reasonCode: 'revision_source_mismatch', message: 'Revision source does not match the approved hash.' };
        }
        if (!isUtf8(bytes)) {
            return { decision: 'hold', reasonCode: 'revision_not_utf8', message: 'Revision source must be valid UTF-8.' };
        }
        const directory = path.join(gitCommonDir, 'arc', 'handoff', slug, 'plan-revisions');
        filename = path.join(directory, name);
        if (!within(gitCommonDir, filename)) {
            return { decision: 'deny', reasonCode: 'path_outside_common_dir', message: 'Revision copy path must stay inside the Git common directory.' };
        }
        await inspectPath(filename, { missing: true });
        await fs.mkdir(directory, { recursive: true, mode: 0o700 });
        await inspectPath(filename, { missing: true });
        const temporaryFile = path.join(directory, `.revision-${randomUUID()}.tmp`);
        const file = await fs.open(temporaryFile, 'wx', 0o600);
        try {
            try {
                await file.writeFile(bytes);
                await file.sync();
            }
            finally {
                await file.close();
            }
            let created = true;
            try {
                await fs.link(temporaryFile, filename);
            }
            catch (error) {
                if (error.code !== 'EEXIST')
                    throw error;
                await inspectPath(filename);
                if (!(await readRevisionBytes(filename)).equals(bytes)) {
                    return { decision: 'deny', reasonCode: 'revision_exists', message: 'A revision copy with different bytes already exists.' };
                }
                created = false;
            }
            return { decision: 'allow', path: filename, contentHash, created };
        }
        finally {
            await fs.rm(temporaryFile, { force: true }).catch(() => { });
        }
    }
    catch (error) {
        if (gitCommonDir && error.symlinkPath && within(gitCommonDir, error.symlinkPath)) {
            const destination = await fs.readlink(error.symlinkPath).catch(() => null);
            if (destination !== null && !within(gitCommonDir, path.resolve(path.dirname(error.symlinkPath), destination))) {
                return { decision: 'deny', reasonCode: 'path_outside_common_dir', message: `Revision copy path must stay inside the Git common directory: ${filename}` };
            }
        }
        const failedPath = error.symlinkPath ?? filename;
        return { decision: 'hold', reasonCode: 'handoff_write_failed', message: failedPath ? `${failedPath}: ${error.message}` : error.message };
    }
}
