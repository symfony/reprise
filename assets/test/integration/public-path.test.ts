import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readJson, rsbuildBuild, rsbuildDev, tmpDir, viteBuild, viteDev } from './support';

const fixture = join(import.meta.dirname, '../fixtures/basic');
const entry = { app: join(fixture, 'app.js') };

function expectManifestKeyedUnderBuild(out: string): void {
    const manifest: Record<string, string> = readJson(out, 'manifest.json');
    expect(manifest['build/app.js']).toMatch(/^\/build\/.*app.*\.js$/);
    for (const key of Object.keys(manifest)) {
        expect(key).toMatch(/^build\//);
    }
}

describe('a publicPath without a trailing slash still keys manifest.json under it', () => {
    it('vite build', async () => {
        const out = tmpDir('public-path-vite');
        await viteBuild(fixture, entry, { outputPath: out, publicPath: '/build' });

        expectManifestKeyedUnderBuild(out);
    });

    it('rsbuild build', async () => {
        const out = tmpDir('public-path-rsbuild');
        await rsbuildBuild(fixture, entry, { outputPath: out, publicPath: '/build' });

        expectManifestKeyedUnderBuild(out);
    });
});

describe('basePath serves the build from a sub-directory', () => {
    // The app lives under /myapp: the browser loads /myapp/build/…, Packages adds /myapp to the references.
    const options = { basePath: '/myapp', publicPath: '/build/' };

    function builtCss(out: string): string {
        const files = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'));
        expect(files.length).toBeGreaterThan(0);
        return files.map((f) => readFileSync(join(out, f), 'utf8')).join('\n');
    }

    function expectBasePathBuild(out: string): void {
        const entrypoints = readJson(out, 'entrypoints.json');
        expect(entrypoints.publicPath).toBe('/myapp/build/');
        for (const reference of [...entrypoints.entryPoints.app.js, ...entrypoints.entryPoints.app.css]) {
            expect(reference).toMatch(/^build\//);
        }

        const manifest: Record<string, string> = readJson(out, 'manifest.json');
        expect(manifest['build/app.js']).toMatch(/^\/myapp\/build\/.*app.*\.js$/);
        for (const [key, value] of Object.entries(manifest)) {
            expect(key).toMatch(/^build\//);
            expect(value).toMatch(/^\/myapp\/build\//);
        }

        // The bundler's own URLs, such as a CSS url(), carry the base path too.
        expect(builtCss(out)).toMatch(/\/myapp\/build\/[^)'"]*logo[^)'"]*\.svg/);
    }

    it('vite build', async () => {
        const out = tmpDir('base-path-vite');
        // No inlining, so the CSS url() of logo.svg stays a URL.
        await viteBuild(fixture, entry, { outputPath: out, ...options }, { build: { assetsInlineLimit: 0 } });

        expectBasePathBuild(out);
    });

    it('rsbuild build', async () => {
        const out = tmpDir('base-path-rsbuild');
        await rsbuildBuild(fixture, entry, { outputPath: out, ...options }, { output: { dataUriLimit: 0 } });

        expectBasePathBuild(out);
    });

    it('vite dev keeps the base path in the dev-server URLs', async () => {
        const out = tmpDir('base-path-vite-dev');
        const server = await viteDev(fixture, entry, { outputPath: out, ...options });
        try {
            const entrypoints = readJson(out, 'entrypoints.json');
            const origin = entrypoints.devServer.origin;
            expect(entrypoints.devServer.client).toBe(`${origin}/myapp/build/@vite/client`);
            expect(entrypoints.entryPoints.app.js).toEqual([`${origin}/myapp/build/app.js`]);
        } finally {
            await server.close();
        }
    });

    it('rsbuild dev keeps the base path in the dev-server URLs', async () => {
        const out = tmpDir('base-path-rsbuild-dev');
        const server = await rsbuildDev(fixture, entry, { outputPath: out, ...options });
        try {
            const entrypoints = readJson(out, 'entrypoints.json');
            expect(entrypoints.entryPoints.app.js[0]).toMatch(
                new RegExp(`^${entrypoints.devServer.origin.replace(/[.]/g, '\\.')}/myapp/build/`)
            );
        } finally {
            await server.server.close();
        }
    });
});
