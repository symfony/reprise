import type { BuildContext, NormalizedGraph } from '../../src/types';
import { describe, expect, it } from 'vitest';
import { buildEntrypoints, buildManifest } from '../../src/core/format';

const ctx: BuildContext = {
    isProd: true,
    devServer: null,
    publicPath: '/build/',
    urlPrefix: '/build/',
    manifestKeyPrefix: 'build/',
};

const graph: NormalizedGraph = {
    entryPoints: {
        app: { js: ['app-a1b2.js'], css: ['app-c3d4.css'], preload: ['vendor-e5f6.js'], dynamic: ['lazy-x.js'] },
        admin: { js: ['admin-99.js'], css: [], preload: [], dynamic: [] },
    },
    assets: [],
};

describe('buildEntrypoints', () => {
    it('emits docroot-relative references (no leading slash) for a build', () => {
        const out = buildEntrypoints(graph, ctx);
        expect(out.entryPoints.app).toEqual({
            js: ['build/app-a1b2.js'],
            css: ['build/app-c3d4.css'],
            preload: ['build/vendor-e5f6.js'],
            dynamic: ['build/lazy-x.js'],
        });
    });

    it('carries the mode/devServer/publicPath fields', () => {
        const out = buildEntrypoints(graph, ctx);
        expect(out.isProd).toBe(true);
        expect(out.devServer).toBeNull();
        expect(out.publicPath).toBe('/build/');
    });

    it('keeps empty arrays for entries without css/preload/dynamic', () => {
        const out = buildEntrypoints(graph, ctx);
        expect(out.entryPoints.admin).toEqual({ js: ['build/admin-99.js'], css: [], preload: [], dynamic: [] });
    });

    it('emits a top-level integrity map keyed by reference when the graph carries hashes', () => {
        const out = buildEntrypoints(
            { ...graph, integrity: { 'app-a1b2.js': 'sha384-JS', 'app-c3d4.css': 'sha384-CSS' } },
            ctx
        );
        expect(out.integrity).toEqual({
            'build/app-a1b2.js': 'sha384-JS',
            'build/app-c3d4.css': 'sha384-CSS',
        });
    });

    it('keeps CDN URLs whole, protocol-relative ones included', () => {
        for (const cdn of ['https://cdn.example.com/build/', '//cdn.example.com/build/']) {
            const out = buildEntrypoints(
                { ...graph, integrity: { 'app-a1b2.js': 'sha384-JS' } },
                { ...ctx, publicPath: cdn, urlPrefix: cdn }
            );
            expect(out.entryPoints.app.js).toEqual([`${cdn}app-a1b2.js`]);
            expect(out.integrity).toEqual({ [`${cdn}app-a1b2.js`]: 'sha384-JS' });
        }
    });

    it('omits integrity when the graph carries no hashes', () => {
        expect(buildEntrypoints(graph, ctx).integrity).toBeUndefined();
    });

    it('builds URLs from urlPrefix but emits the original publicPath field', () => {
        const devCtx: BuildContext = {
            isProd: false,
            devServer: { origin: 'http://127.0.0.1:5173', client: 'http://127.0.0.1:5173/build/@vite/client' },
            publicPath: '/build/',
            urlPrefix: 'http://127.0.0.1:5173/build/',
            manifestKeyPrefix: 'build/',
        };
        const out = buildEntrypoints(
            { entryPoints: { app: { js: ['assets/app.js'], css: [], preload: [], dynamic: [] } }, assets: [] },
            devCtx
        );
        expect(out.publicPath).toBe('/build/');
        expect(out.devServer).toEqual({
            origin: 'http://127.0.0.1:5173',
            client: 'http://127.0.0.1:5173/build/@vite/client',
        });
        expect(out.entryPoints.app.js).toEqual(['http://127.0.0.1:5173/build/assets/app.js']);
    });
});

describe('buildManifest', () => {
    it('maps logical keys (prefixed) to public URLs, sorted', () => {
        const assets = [
            { logicalName: 'app.js', fileName: 'app-a1b2.js' },
            { logicalName: 'app.css', fileName: 'app-c3d4.css' },
            { logicalName: 'images/logo.png', fileName: 'logo-77.png' },
        ];
        expect(buildManifest(assets, ctx)).toEqual({
            'build/app.css': '/build/app-c3d4.css',
            'build/app.js': '/build/app-a1b2.js',
            'build/images/logo.png': '/build/logo-77.png',
        });
    });

    it('returns an empty object for no assets', () => {
        expect(buildManifest([], ctx)).toEqual({});
    });

    it('builds values from publicPath, keys from manifestKeyPrefix', () => {
        const cdn = { publicPath: 'https://cdn.example.com/assets/', manifestKeyPrefix: 'build/' };
        expect(buildManifest([{ logicalName: 'app.js', fileName: 'app-a1b2.js' }], cdn)).toEqual({
            'build/app.js': 'https://cdn.example.com/assets/app-a1b2.js',
        });
    });
});
