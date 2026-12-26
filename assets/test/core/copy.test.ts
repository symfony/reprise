import { mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ResolvedCopyEntry } from '../../src/types';
import {
    contentHash,
    copyWatchDirs,
    enumerateCopyFiles,
    hashedName,
    isCopySource,
    resolveCopyFiles,
    writeDevCopyFiles,
} from '../../src/core/copy';

const src = join(import.meta.dirname, '../fixtures/copy-src');
const binSrc = join(import.meta.dirname, '../fixtures/copy-binary');

function entry(over: Partial<ResolvedCopyEntry> = {}): ResolvedCopyEntry {
    return { from: src, to: 'images', pattern: /.*/, includeSubdirectories: true, hash: true, ...over };
}

describe('enumerateCopyFiles', () => {
    it('recurses and builds forward-slash logical names under `to`', () => {
        const names = enumerateCopyFiles([entry()])
            .map((f) => f.logicalName)
            .sort();
        expect(names).toEqual(['images/icons/cat.svg', 'images/logo.svg', 'images/notes.txt']);
    });

    it('filters by pattern against the from-relative path', () => {
        const names = enumerateCopyFiles([entry({ pattern: /\.svg$/ })])
            .map((f) => f.logicalName)
            .sort();
        expect(names).toEqual(['images/icons/cat.svg', 'images/logo.svg']);
    });

    it.each([/\.svg$/g, /^.*\.svg$/y])('matches every file with the stateful pattern %s', (pattern) => {
        const entries = [entry({ pattern })];

        const names = enumerateCopyFiles(entries).map((f) => f.logicalName);

        expect(names.sort()).toEqual(['images/icons/cat.svg', 'images/logo.svg']);
    });

    describe('with a symlinked subdirectory', () => {
        // `junction` needs no privilege on Windows; other platforms ignore the type.
        function linkedSource(target?: string): string {
            const from = mkdtempSync(join(tmpdir(), 'reprise-copy-link-'));
            writeFileSync(join(from, 'logo.svg'), '<svg/>');
            symlinkSync(target ?? from, join(from, 'linked'), 'junction');
            return from;
        }

        it('follows the link', () => {
            const entries = [entry({ from: linkedSource(src), pattern: /\.svg$/ })];

            const names = enumerateCopyFiles(entries).map((f) => f.logicalName);

            expect(names.sort()).toEqual(['images/linked/icons/cat.svg', 'images/linked/logo.svg', 'images/logo.svg']);
        });

        it('skips the link when includeSubdirectories is false', () => {
            const entries = [entry({ from: linkedSource(src), includeSubdirectories: false })];

            const names = enumerateCopyFiles(entries).map((f) => f.logicalName);

            expect(names).toEqual(['images/logo.svg']);
        });

        it('does not loop on a link to a parent directory', () => {
            const entries = [entry({ from: linkedSource() })];

            const names = enumerateCopyFiles(entries).map((f) => f.logicalName);

            expect(names).toEqual(['images/logo.svg']);
        });

        it('copies a directory linked twice under both names', () => {
            const from = linkedSource(binSrc);
            symlinkSync(binSrc, join(from, 'other'), 'junction');

            const names = enumerateCopyFiles([entry({ from, pattern: /\.png$/ })]).map((f) => f.logicalName);

            expect(names.sort()).toEqual(['images/linked/pixel.png', 'images/other/pixel.png']);
        });
    });

    it('skips subdirectories when includeSubdirectories is false', () => {
        const names = enumerateCopyFiles([entry({ includeSubdirectories: false })])
            .map((f) => f.logicalName)
            .sort();
        expect(names).toEqual(['images/logo.svg', 'images/notes.txt']);
    });

    it('warns and skips a missing `from` instead of throwing', () => {
        expect(enumerateCopyFiles([entry({ from: join(src, 'does-not-exist') })])).toEqual([]);
    });

    it('copies at the root of outputPath when `to` is empty', () => {
        const names = enumerateCopyFiles([entry({ to: '', pattern: /\.txt$/ })])
            .map((f) => f.logicalName)
            .sort();
        expect(names).toEqual(['notes.txt']);
    });

    it('aggregates multiple entries under their own `to` prefixes', () => {
        const names = enumerateCopyFiles([
            entry({ to: 'a', pattern: /\.svg$/ }),
            { from: binSrc, to: 'b', pattern: /.*/, includeSubdirectories: true, hash: true },
        ])
            .map((f) => f.logicalName)
            .sort();
        expect(names).toEqual(['a/icons/cat.svg', 'a/logo.svg', 'b/pixel.png']);
    });
});

describe('hashedName', () => {
    it('injects the hash before the extension, preserving subdirs', () => {
        expect(hashedName('images/icons/cat.svg', 'a1b2c3d4')).toBe('images/icons/cat.a1b2c3d4.svg');
    });

    it('appends the hash when there is no extension', () => {
        expect(hashedName('images/LICENSE', 'a1b2c3d4')).toBe('images/LICENSE.a1b2c3d4');
    });
});

describe('resolveCopyFiles', () => {
    it('uses hashed physical names', () => {
        const logo = resolveCopyFiles([entry()]).find((f) => f.logicalName === 'images/logo.svg')!;
        expect(logo.physicalName).toMatch(/^images\/logo\.[0-9a-f]{8}\.svg$/);
        expect(logo.source).toBeInstanceOf(Buffer);
    });

    it('keeps the logical path and moves the hash to versionQuery for `hash: false` entries', () => {
        const logo = resolveCopyFiles([entry({ hash: false })]).find((f) => f.logicalName === 'images/logo.svg')!;
        expect(logo.physicalName).toBe('images/logo.svg');
        expect(logo.versionQuery).toMatch(/^\?[0-9a-f]{8}$/);
    });
});

describe('writeDevCopyFiles', () => {
    const tmp = (): string => mkdtempSync(join(tmpdir(), 'reprise-copy-'));

    it.each([true, false])('writes the files verbatim and keys them unversioned (hash: %s)', (hash) => {
        const out = tmp();
        const logo = writeDevCopyFiles([entry({ hash })], out).find((f) => f.logicalName === 'images/logo.svg');
        expect(logo).toEqual({ logicalName: 'images/logo.svg', physicalName: 'images/logo.svg', versionQuery: '' });
        expect(readFileSync(join(out, 'images/logo.svg')).equals(readFileSync(join(src, 'logo.svg')))).toBe(true);
    });

    it('skips a file whose source is unchanged since the previous call', () => {
        const out = tmp();
        const written = new Map<string, string>();
        writeDevCopyFiles([entry()], out, written);
        writeFileSync(join(out, 'images/logo.svg'), 'stale');
        writeDevCopyFiles([entry()], out, written);
        expect(readFileSync(join(out, 'images/logo.svg'), 'utf8')).toBe('stale');
    });

    it('rewrites a file whose source changed since the previous call', () => {
        const from = tmp();
        const out = tmp();
        const written = new Map<string, string>();
        writeFileSync(join(from, 'logo.svg'), 'v1');
        writeDevCopyFiles([entry({ from })], out, written);
        writeFileSync(join(from, 'logo.svg'), 'version 2');
        writeDevCopyFiles([entry({ from })], out, written);
        expect(readFileSync(join(out, 'images/logo.svg'), 'utf8')).toBe('version 2');
    });
});

describe('copyWatchDirs', () => {
    it('lists each `from` and the targets of its symlinked subdirectories', () => {
        const from = mkdtempSync(join(tmpdir(), 'reprise-copy-watch-'));
        symlinkSync(binSrc, join(from, 'linked'), 'junction');

        const dirs = copyWatchDirs([entry({ from }), entry()]);

        expect(dirs).toEqual([from, realpathSync(binSrc), src]);
    });

    it('keeps a missing `from`, so its creation is noticed', () => {
        const from = join(src, 'does-not-exist');

        const dirs = copyWatchDirs([entry({ from })]);

        expect(dirs).toEqual([from]);
    });
});

describe('isCopySource', () => {
    it.each([
        ['a file of the directory', join(src, 'logo.svg'), true],
        ['a nested file', join(src, 'icons/cat.svg'), true],
        ['the directory itself', src, true],
        ['a sibling sharing the prefix', `${src}-other/logo.svg`, false],
        ['a parent', join(src, '..'), false],
    ])('%s', (_case, file, expected) => {
        const entries = [entry({ from: `${src}/` })];

        const result = isCopySource(file, entries);

        expect(result).toBe(expected);
    });
});

describe('contentHash', () => {
    it('is deterministic and 8 hex chars', () => {
        const h = contentHash(Buffer.from('hello'));
        expect(h).toMatch(/^[0-9a-f]{8}$/);
        expect(h).toBe(contentHash(Buffer.from('hello')));
    });
});
