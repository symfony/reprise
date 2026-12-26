import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readJson, rsbuildBuild, tmpDir, viteBuild } from './support';

const fixture = join(import.meta.dirname, '../fixtures/css-order');
const input = { app: join(fixture, 'app.js'), admin: join(fixture, 'admin.js') };
const options = { publicPath: '/build/', integrity: { enabled: true } };

function expectEveryEntryToListTheStylesheet(out: string): void {
    const { entryPoints, integrity } = readJson(out, 'entrypoints.json');
    const [file] = entryPoints.app.css;

    expect(entryPoints.app.css).toHaveLength(1);
    expect(entryPoints.admin.css).toEqual([file]);
    expect(integrity[file]).toMatch(/^sha384-/);
    expect(Object.values(readJson(out, 'manifest.json'))).toContain(`/${file}`);
    const content = readFileSync(join(out, file.replace(/^build\//, '')), 'utf8');
    expect(content).toContain('.vendor-rule');
    expect(content).toContain('.app-rule');
}

describe('a build merging all its CSS into one stylesheet lists it for every entry', () => {
    it('vite, with `build.cssCodeSplit: false`', async () => {
        const out = tmpDir('single-css-vite');

        await viteBuild(fixture, input, { ...options, outputPath: out }, { build: { cssCodeSplit: false } });

        expectEveryEntryToListTheStylesheet(out);
    });

    it('rsbuild, with a `splitChunks` cache group', async () => {
        const out = tmpDir('single-css-rsbuild');
        const styles = { name: 'styles', type: 'css/mini-extract', chunks: 'all' as const, enforce: true };

        await rsbuildBuild(
            fixture,
            input,
            { ...options, outputPath: out },
            { tools: { rspack: { optimization: { splitChunks: { cacheGroups: { styles } } } } } }
        );

        expectEveryEntryToListTheStylesheet(out);
    });
});
