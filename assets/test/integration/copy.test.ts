import type { RsbuildPlugin } from '@rsbuild/core';
import type { ViteDevServer } from 'vite';
import {
    appendFileSync,
    cpSync,
    existsSync,
    readFileSync,
    rmSync,
    statSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createCompileWaiter, readJson, rsbuildBuild, rsbuildDev, tmpDir, viteBuild, viteDev } from './support';

const fixture = join(import.meta.dirname, '../fixtures/basic');
const input = { app: join(fixture, 'app.js') };
const copySrc = join(import.meta.dirname, '../fixtures/copy-src');
const copyBinary = join(import.meta.dirname, '../fixtures/copy-binary');
const copy = [{ from: copySrc, to: 'images' }];
const WAIT = { timeout: 10_000 };
// Leaves a rebuild the time to finish between two writes.
const SLOW_POLL = { timeout: 10_000, interval: 500 };

function linkedCopySource(): string {
    const dir = tmpDir('copy-links-src');
    for (const name of ['a.svg', 'b.svg']) writeFileSync(join(dir, name), '<svg/>');
    // `junction` needs no privilege on Windows; other platforms ignore the type.
    symlinkSync(copySrc, join(dir, 'linked'), 'junction');
    return dir;
}

// A copy of the fixture, so a rebuild can be triggered by editing its entry.
function editableFixture(): string {
    const dir = tmpDir('copy-dev-src');
    cpSync(fixture, dir, { recursive: true });
    // Backdated, or the watcher can count the copy itself as a change.
    const past = new Date(Date.now() - 60_000);
    for (const path of [join(dir, 'app.js'), dir]) utimesSync(path, past, past);
    return dir;
}

describe('vite copy', () => {
    it('build: copied files are hashed on disk and keyed in manifest.json', async () => {
        const out = tmpDir('copy-vite-build');
        await viteBuild(fixture, input, { outputPath: out, publicPath: '/build/', copy });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.[0-9a-f]{8}\.svg$/);
        expect(manifest['build/images/icons/cat.svg']).toMatch(/^\/build\/images\/icons\/cat\.[0-9a-f]{8}\.svg$/);

        const physical = manifest['build/images/logo.svg'].replace('/build/', '');
        expect(existsSync(join(out, physical))).toBe(true);
    });

    it('build: `hash: false` entries keep their logical path, versioned in the manifest query', async () => {
        const out = tmpDir('copy-vite-nohash');
        await viteBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: 'images', hash: false }],
        });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.svg\?[0-9a-f]{8}$/);
        expect(existsSync(join(out, 'images/logo.svg'))).toBe(true);
    });

    it('build: a `g` pattern and a symlinked subdirectory leave no file out', async () => {
        const from = linkedCopySource();
        const out = tmpDir('copy-vite-links');

        await viteBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from, to: 'images', pattern: /\.svg$/g }],
        });

        const keys = Object.keys(readJson(out, 'manifest.json')).filter((key) => key.startsWith('build/images/'));
        expect(keys).toEqual([
            'build/images/a.svg',
            'build/images/b.svg',
            'build/images/linked/icons/cat.svg',
            'build/images/linked/logo.svg',
        ]);
    });

    it('build: an empty `to` copies at the root of outputPath', async () => {
        const out = tmpDir('copy-vite-root');
        await viteBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: '', hash: false }],
        });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/logo.svg']).toMatch(/^\/build\/logo\.svg\?[0-9a-f]{8}$/);
        expect(existsSync(join(out, 'logo.svg'))).toBe(true);
    });

    it('build: no copy option leaves the manifest without image keys', async () => {
        const out = tmpDir('copy-vite-off');
        await viteBuild(fixture, input, { outputPath: out, publicPath: '/build/' });
        const manifest = readJson(out, 'manifest.json');
        expect(Object.keys(manifest).some((k) => k.startsWith('build/images/'))).toBe(false);
    });

    it('build: a `to` with a leading "./" yields clean, non-relative fileNames and manifest keys', async () => {
        // Regression: Rollup rejects an emitted asset fileName that looks relative ("./images/…"),
        // so this build threw before `to` normalization stripped the leading "./".
        const out = tmpDir('copy-vite-dotslash');
        await viteBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: './images/' }],
        });
        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.[0-9a-f]{8}\.svg$/);
        expect(Object.keys(manifest).some((k) => k.includes('/./'))).toBe(false);
    });

    it('build: preserves binary file bytes exactly', async () => {
        const out = tmpDir('copy-vite-bin');
        await viteBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copyBinary, to: 'bin' }],
        });
        const manifest = readJson(out, 'manifest.json');
        const physical = manifest['build/bin/pixel.png'].replace('/build/', '');
        expect(readFileSync(join(out, physical)).equals(readFileSync(join(copyBinary, 'pixel.png')))).toBe(true);
    });

    it('build: emits copied files as bundle assets (shown in the output)', async () => {
        const out = tmpDir('copy-vite-emit');
        let bundleKeys: string[] = [];
        await viteBuild(
            fixture,
            input,
            { outputPath: out, publicPath: '/build/', copy },
            {
                plugins: [
                    {
                        name: 'capture-bundle',
                        generateBundle(_options, bundle) {
                            bundleKeys = Object.keys(bundle);
                        },
                    },
                ],
            }
        );
        expect(bundleKeys.some((k) => /^images\/logo\.[0-9a-f]{8}\.svg$/.test(k))).toBe(true);
    });

    describe('dev', () => {
        let server: ViteDevServer;
        let out: string;

        beforeEach(async () => {
            out = tmpDir('copy-vite-dev');
            server = await viteDev(
                fixture,
                input,
                { outputPath: out, publicPath: '/build/', copy },
                { server: { host: '127.0.0.1' } }
            );
        });

        afterEach(async () => {
            await server.close();
        });

        it('copies files verbatim on disk and keys them with relative URLs in manifest.json', () => {
            const manifest = readJson(out, 'manifest.json');
            expect(manifest['build/images/logo.svg']).toBe('/build/images/logo.svg');
            expect(manifest['build/images/icons/cat.svg']).toBe('/build/images/icons/cat.svg');
            expect(existsSync(join(out, 'images/logo.svg'))).toBe(true);
        });
    });

    it('dev: a rebuild leaves unchanged copied files alone', async () => {
        const dir = editableFixture();
        const out = tmpDir('copy-vite-dev-rebuild');
        const server = await viteDev(
            dir,
            { app: join(dir, 'app.js') },
            { outputPath: out, publicPath: '/build/', copy },
            { server: { host: '127.0.0.1' } }
        );
        try {
            writeFileSync(join(out, 'images/logo.svg'), 'stale');
            let changed = false;
            server.watcher.on('change', () => (changed = true));
            // Written again on each poll: the watcher can miss a change made before it is fully attached.
            await expect
                .poll(() => {
                    appendFileSync(join(dir, 'app.js'), 'console.log(2);\n');
                    return changed;
                }, WAIT)
                .toBe(true);
            expect(readFileSync(join(out, 'images/logo.svg'), 'utf8')).toBe('stale');
        } finally {
            await server.close();
        }
    });

    it('dev: editing, adding or removing a copied file updates the copy and the manifest', async () => {
        // Outside the root, which the bundler would watch anyway.
        const from = tmpDir('copy-vite-dev-from');
        writeFileSync(join(from, 'logo.svg'), 'v1');
        const out = tmpDir('copy-vite-dev-refresh');
        const metadataPath = tmpDir('copy-vite-dev-refresh-metadata');
        const logo = (): string => readFileSync(join(out, 'images/logo.svg'), 'utf8');
        const keys = (): string[] => Object.keys(readJson(metadataPath, 'manifest.json'));
        const options = { outputPath: out, metadataPath, publicPath: '/build/', copy: [{ from, to: 'images' }] };
        const server = await viteDev(fixture, input, options, { server: { host: '127.0.0.1' } });
        try {
            expect(logo()).toBe('v1');

            // Written again on each poll: the watcher can miss a change made before it is fully attached.
            let version = 1;
            await expect
                .poll(() => {
                    writeFileSync(join(from, 'logo.svg'), `v${++version}`);
                    return logo();
                }, SLOW_POLL)
                .not.toBe('v1');

            writeFileSync(join(from, 'new.svg'), 'new');
            await expect.poll(keys, WAIT).toContain('build/images/new.svg');
            expect(readFileSync(join(out, 'images/new.svg'), 'utf8')).toBe('new');

            rmSync(join(from, 'new.svg'));
            await expect.poll(keys, WAIT).not.toContain('build/images/new.svg');
        } finally {
            await server.close();
        }
    });

    it('dev: editing a file of a symlinked subdirectory updates the copy', async () => {
        const target = tmpDir('copy-vite-dev-target');
        writeFileSync(join(target, 'logo.svg'), 'v1');
        const from = tmpDir('copy-vite-dev-linked');
        symlinkSync(target, join(from, 'linked'), 'junction');
        const out = tmpDir('copy-vite-dev-linked-out');
        const options = { outputPath: out, publicPath: '/build/', copy: [{ from, to: 'images' }] };
        const server = await viteDev(fixture, input, options, { server: { host: '127.0.0.1' } });
        try {
            let version = 1;
            await expect
                .poll(() => {
                    writeFileSync(join(target, 'logo.svg'), `v${++version}`);
                    return readFileSync(join(out, 'images/linked/logo.svg'), 'utf8');
                }, SLOW_POLL)
                .not.toBe('v1');
        } finally {
            await server.close();
        }
    });

    it('dev: a copy directory holding the metadata files does not refresh forever', async () => {
        const from = tmpDir('copy-vite-dev-loop');
        writeFileSync(join(from, 'logo.svg'), 'v1');
        const metadataPath = join(from, 'metadata');
        const server = await viteDev(
            fixture,
            input,
            {
                outputPath: join(from, 'build'),
                metadataPath,
                publicPath: '/build/',
                copy: [{ from, to: 'images', pattern: /^logo\.svg$/ }],
            },
            { server: { host: '127.0.0.1' } }
        );
        try {
            await expect.poll(() => Object.keys(server.watcher.getWatched()), WAIT).toContain(metadataPath);
            writeFileSync(join(from, 'logo.svg'), 'version 2');
            await expect.poll(() => readFileSync(join(from, 'build/images/logo.svg'), 'utf8'), WAIT).toBe('version 2');
            await sleep(500);
            const settled = statSync(join(metadataPath, 'manifest.json')).mtimeMs;

            await sleep(1_000);

            expect(statSync(join(metadataPath, 'manifest.json')).mtimeMs).toBe(settled);
        } finally {
            await server.close();
        }
    });
});

describe('rsbuild copy', () => {
    it('build: copied files are hashed on disk and keyed in manifest.json', async () => {
        const out = tmpDir('copy-rsbuild-build');
        await rsbuildBuild(fixture, input, { outputPath: out, publicPath: '/build/', copy });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.[0-9a-f]{8}\.svg$/);
        expect(manifest['build/images/icons/cat.svg']).toMatch(/^\/build\/images\/icons\/cat\.[0-9a-f]{8}\.svg$/);

        const physical = manifest['build/images/logo.svg'].replace('/build/', '');
        expect(existsSync(join(out, physical))).toBe(true);
    });

    it('build: `hash: false` entries keep their logical path, versioned in the manifest query', async () => {
        const out = tmpDir('copy-rsbuild-nohash');
        await rsbuildBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: 'images', hash: false }],
        });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.svg\?[0-9a-f]{8}$/);
        expect(existsSync(join(out, 'images/logo.svg'))).toBe(true);
    });

    it('build: a `g` pattern and a symlinked subdirectory leave no file out', async () => {
        const from = linkedCopySource();
        const out = tmpDir('copy-rsbuild-links');

        await rsbuildBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from, to: 'images', pattern: /\.svg$/g }],
        });

        const keys = Object.keys(readJson(out, 'manifest.json')).filter((key) => key.startsWith('build/images/'));
        expect(keys).toEqual([
            'build/images/a.svg',
            'build/images/b.svg',
            'build/images/linked/icons/cat.svg',
            'build/images/linked/logo.svg',
        ]);
    });

    it('build: an empty `to` copies at the root of outputPath', async () => {
        const out = tmpDir('copy-rsbuild-root');
        await rsbuildBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: '', hash: false }],
        });

        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/logo.svg']).toMatch(/^\/build\/logo\.svg\?[0-9a-f]{8}$/);
        expect(existsSync(join(out, 'logo.svg'))).toBe(true);
    });

    it('build: no copy option leaves the manifest without image keys', async () => {
        const out = tmpDir('copy-rsbuild-off');
        await rsbuildBuild(fixture, input, { outputPath: out, publicPath: '/build/' });
        const manifest = readJson(out, 'manifest.json');
        expect(Object.keys(manifest).some((k) => k.startsWith('build/images/'))).toBe(false);
    });

    it('build: a `to` with a leading "./" yields clean manifest keys (no "build/./…")', async () => {
        // Regression: without `to` normalization the keys came out as "build/./images/…".
        const out = tmpDir('copy-rsbuild-dotslash');
        await rsbuildBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copySrc, to: './images/' }],
        });
        const manifest = readJson(out, 'manifest.json');
        expect(manifest['build/images/logo.svg']).toMatch(/^\/build\/images\/logo\.[0-9a-f]{8}\.svg$/);
        expect(Object.keys(manifest).some((k) => k.includes('/./'))).toBe(false);
    });

    it('build: preserves binary file bytes exactly', async () => {
        const out = tmpDir('copy-rsbuild-bin');
        await rsbuildBuild(fixture, input, {
            outputPath: out,
            publicPath: '/build/',
            copy: [{ from: copyBinary, to: 'bin' }],
        });
        const manifest = readJson(out, 'manifest.json');
        const physical = manifest['build/bin/pixel.png'].replace('/build/', '');
        expect(readFileSync(join(out, physical)).equals(readFileSync(join(copyBinary, 'pixel.png')))).toBe(true);
    });

    it('build: emits copied files as Rspack compilation assets (shown in the output)', async () => {
        const out = tmpDir('copy-rsbuild-emit');
        let assetNames: string[] = [];
        const captureAssets: RsbuildPlugin = {
            name: 'capture-assets',
            setup(api) {
                api.onAfterCreateCompiler(({ compiler }) => {
                    const cs = 'compilers' in compiler ? compiler.compilers : [compiler];
                    for (const c of cs) {
                        c.hooks.done.tap('capture-assets', (stats) => {
                            assetNames = ((stats.toJson({ assets: true }).assets ?? []) as { name: string }[]).map(
                                (a) => a.name
                            );
                        });
                    }
                });
            },
        };
        await rsbuildBuild(
            fixture,
            input,
            { outputPath: out, publicPath: '/build/', copy },
            { plugins: [captureAssets] }
        );
        expect(assetNames.some((n) => /^images\/logo\.[0-9a-f]{8}\.svg$/.test(n))).toBe(true);
    });

    it('dev: copies files verbatim on disk and keys them with relative URLs in manifest.json', async () => {
        const out = tmpDir('copy-rsbuild-dev');
        const server = await rsbuildDev(fixture, input, { outputPath: out, publicPath: '/build/', copy });
        try {
            const manifest = readJson(out, 'manifest.json');
            expect(manifest['build/images/logo.svg']).toBe('/build/images/logo.svg');
            expect(manifest['build/images/icons/cat.svg']).toBe('/build/images/icons/cat.svg');
            expect(existsSync(join(out, 'images/logo.svg'))).toBe(true);
        } finally {
            await server.server.close();
        }
    });

    it('dev: a rebuild leaves unchanged copied files alone', async () => {
        const dir = editableFixture();
        const out = tmpDir('copy-rsbuild-dev-rebuild');
        const compile = createCompileWaiter();
        const server = await rsbuildDev(
            dir,
            { app: join(dir, 'app.js') },
            { outputPath: out, publicPath: '/build/', copy },
            { plugins: [compile.plugin] }
        );
        try {
            writeFileSync(join(out, 'images/logo.svg'), 'stale');
            const rebuilt = compile.next();
            appendFileSync(join(dir, 'app.js'), 'console.log(2);\n');
            expect(await rebuilt).toEqual([]);
            expect(readFileSync(join(out, 'images/logo.svg'), 'utf8')).toBe('stale');
        } finally {
            await server.server.close();
        }
    });

    it('dev: editing, adding or removing a copied file updates the copy and the manifest', async () => {
        // Outside the root, which the bundler would watch anyway.
        const from = tmpDir('copy-rsbuild-dev-from');
        writeFileSync(join(from, 'logo.svg'), 'v1');
        const out = tmpDir('copy-rsbuild-dev-refresh');
        const metadataPath = tmpDir('copy-rsbuild-dev-refresh-metadata');
        const logo = (): string => readFileSync(join(out, 'images/logo.svg'), 'utf8');
        const keys = (): string[] => Object.keys(readJson(metadataPath, 'manifest.json'));
        const options = { outputPath: out, metadataPath, publicPath: '/build/', copy: [{ from, to: 'images' }] };
        const server = await rsbuildDev(fixture, input, options);
        try {
            expect(logo()).toBe('v1');

            // Written again on each poll: the watcher can miss a change made before it is fully attached.
            let version = 1;
            await expect
                .poll(() => {
                    writeFileSync(join(from, 'logo.svg'), `v${++version}`);
                    return logo();
                }, SLOW_POLL)
                .not.toBe('v1');

            writeFileSync(join(from, 'new.svg'), 'new');
            await expect.poll(keys, WAIT).toContain('build/images/new.svg');
            expect(readFileSync(join(out, 'images/new.svg'), 'utf8')).toBe('new');

            rmSync(join(from, 'new.svg'));
            await expect.poll(keys, WAIT).not.toContain('build/images/new.svg');
        } finally {
            await server.server.close();
        }
    });

    it('dev: editing a file of a symlinked subdirectory updates the copy', async () => {
        const target = tmpDir('copy-rsbuild-dev-target');
        writeFileSync(join(target, 'logo.svg'), 'v1');
        const from = tmpDir('copy-rsbuild-dev-linked');
        symlinkSync(target, join(from, 'linked'), 'junction');
        const out = tmpDir('copy-rsbuild-dev-linked-out');
        const options = { outputPath: out, publicPath: '/build/', copy: [{ from, to: 'images' }] };
        const server = await rsbuildDev(fixture, input, options);
        try {
            let version = 1;
            await expect
                .poll(() => {
                    writeFileSync(join(target, 'logo.svg'), `v${++version}`);
                    return readFileSync(join(out, 'images/linked/logo.svg'), 'utf8');
                }, SLOW_POLL)
                .not.toBe('v1');
        } finally {
            await server.server.close();
        }
    });

    it('dev: a copy directory holding the metadata files does not refresh forever', async () => {
        const from = tmpDir('copy-rsbuild-dev-loop');
        writeFileSync(join(from, 'logo.svg'), 'v1');
        const metadataPath = join(from, 'metadata');
        const server = await rsbuildDev(fixture, input, {
            outputPath: join(from, 'build'),
            metadataPath,
            publicPath: '/build/',
            copy: [{ from, to: 'images', pattern: /^logo\.svg$/ }],
        });
        try {
            let version = 1;
            await expect
                .poll(() => {
                    writeFileSync(join(from, 'logo.svg'), `v${++version}`);
                    return readFileSync(join(from, 'build/images/logo.svg'), 'utf8');
                }, SLOW_POLL)
                .not.toBe('v1');
            await sleep(500);
            const settled = statSync(join(metadataPath, 'manifest.json')).mtimeMs;

            await sleep(1_000);

            expect(statSync(join(metadataPath, 'manifest.json')).mtimeMs).toBe(settled);
        } finally {
            await server.server.close();
        }
    });
});
