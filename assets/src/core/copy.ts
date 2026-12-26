import type { ResolvedCopyEntry } from '../types';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, sep } from 'node:path';

export interface CopyResult {
    /** Path used for the manifest key, e.g. `images/icons/cat.svg`. */
    logicalName: string;
    /** Path written under outputPath: content-hashed in build, verbatim in dev and for `hash: false` entries. */
    physicalName: string;
    /** `?<contenthash>` appended to the manifest value for `hash: false` entries in build, `''` otherwise. */
    versionQuery: string;
    source: Buffer;
}

function walk(
    dir: string,
    includeSubdirectories: boolean,
    onLinkedDir?: (target: string) => void,
    parents: string[] = []
): string[] {
    const realDir = realpathSync(dir);
    // A symlink back to a directory being walked would recurse forever.
    if (parents.includes(realDir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const abs = join(dir, entry.name);
        const target = entry.isSymbolicLink() ? statSync(abs, { throwIfNoEntry: false }) : entry;
        if (target?.isDirectory()) {
            if (!includeSubdirectories) continue;
            if (entry.isSymbolicLink()) onLinkedDir?.(realpathSync(abs));
            out.push(...walk(abs, includeSubdirectories, onLinkedDir, [...parents, realDir]));
        } else {
            out.push(abs);
        }
    }
    return out;
}

export function enumerateCopyFiles(
    entries: ResolvedCopyEntry[]
): Array<{ absPath: string; logicalName: string; hash: boolean }> {
    const out: Array<{ absPath: string; logicalName: string; hash: boolean }> = [];
    for (const entry of entries) {
        let files: string[];
        try {
            files = walk(entry.from, entry.includeSubdirectories);
        } catch {
            console.warn(`[@symfony/reprise] copy: source directory "${entry.from}" not found, skipping`);
            continue;
        }
        for (const absPath of files) {
            const rel = relative(entry.from, absPath).split(sep).join('/');
            // Not `test()`, which resumes from the previous match with a `g` or `y` pattern.
            if (rel.search(entry.pattern) === -1) continue;
            out.push({ absPath, logicalName: entry.to ? `${entry.to}/${rel}` : rel, hash: entry.hash });
        }
    }
    return out;
}

/** The directories to copy from, plus the targets of symlinked subdirectories: Rspack's watcher does not follow links. */
export function copyWatchDirs(entries: ResolvedCopyEntry[]): string[] {
    return entries.flatMap((entry) => {
        const dirs = [entry.from];
        try {
            walk(entry.from, entry.includeSubdirectories, (target) => dirs.push(target));
        } catch {
            // Watching a missing `from` is enough to notice its creation.
        }
        return dirs;
    });
}

/** Whether `file` is, or sits under, a directory to copy from. */
export function isCopySource(file: string, entries: ResolvedCopyEntry[]): boolean {
    return entries.some((entry) => {
        const rel = relative(entry.from, file);
        return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
    });
}

export function contentHash(source: Buffer): string {
    return createHash('sha256').update(source).digest('hex').slice(0, 8);
}

export function hashedName(logicalName: string, hash: string): string {
    const ext = extname(logicalName);
    const base = ext ? logicalName.slice(0, -ext.length) : logicalName;
    return `${base}.${hash}${ext}`;
}

export function resolveCopyFiles(entries: ResolvedCopyEntry[]): CopyResult[] {
    return enumerateCopyFiles(entries).map(({ absPath, logicalName, hash }) => {
        const source = readFileSync(absPath);
        const version = contentHash(source);
        return hash
            ? { logicalName, physicalName: hashedName(logicalName, version), versionQuery: '', source }
            : { logicalName, physicalName: logicalName, versionQuery: `?${version}`, source };
    });
}

// Called again on every dev rebuild or change: `written` lets it skip the files whose source did not change.
export function writeDevCopyFiles(
    entries: ResolvedCopyEntry[],
    outputPath: string,
    written: Map<string, string> = new Map()
): Omit<CopyResult, 'source'>[] {
    return enumerateCopyFiles(entries).map(({ absPath, logicalName }) => {
        const { mtimeMs, size } = statSync(absPath);
        const stamp = `${absPath}:${mtimeMs}:${size}`;
        if (written.get(logicalName) !== stamp) {
            const dest = join(outputPath, logicalName);
            mkdirSync(dirname(dest), { recursive: true });
            writeFileSync(dest, readFileSync(absPath));
            written.set(logicalName, stamp);
        }
        return { logicalName, physicalName: logicalName, versionQuery: '' };
    });
}
