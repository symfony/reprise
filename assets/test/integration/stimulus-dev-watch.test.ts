import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import SymfonyVite from '../../src/vite';
import { rsbuildDev, tmpDir } from './support';

const LAZY_GREET = "/* stimulusFetch: 'lazy' */\nexport default class {}\n";
const GREET_IS_LAZY = /"greet":\s*\(\)\s*=>/;
const WAIT = { timeout: 10_000 };

// The extra controllers dir sits outside the root, which the bundler would watch anyway.
function stimulusApp(): { dir: string; admin: string } {
    const dir = tmpDir('stim-watch');
    mkdirSync(join(dir, 'controllers'));
    writeFileSync(
        join(dir, 'app.js'),
        "import { eagerControllers, lazyControllers } from 'virtual:symfony/controllers'\n" +
            'globalThis.__controllers = { eagerControllers, lazyControllers }\n'
    );
    writeFileSync(join(dir, 'controllers.json'), '{ "controllers": {} }\n');
    writeFileSync(join(dir, 'controllers/greet_controller.js'), 'export default class {}\n');
    return { dir, admin: tmpDir('stim-watch-admin') };
}

describe('the dev server picks up Stimulus changes without a restart', () => {
    it('vite', async () => {
        const { dir, admin } = stimulusApp();
        const server = await createServer({
            root: dir,
            logLevel: 'silent',
            server: { hmr: false },
            plugins: [
                SymfonyVite({
                    outputPath: join(dir, 'public/build'),
                    publicPath: '/build/',
                    stimulus: {
                        controllersJson: join(dir, 'controllers.json'),
                        controllersDirs: { admin },
                    },
                }),
            ],
        });
        const read = (): Promise<string> =>
            server.transformRequest('virtual:symfony/controllers').then(
                (result) => result?.code ?? '',
                (error: Error) => error.message
            );

        try {
            const initial = await read();
            expect(initial).toContain('"greet"');
            expect(initial).not.toMatch(GREET_IS_LAZY);

            await expect.poll(() => Object.keys(server.watcher.getWatched()), WAIT).toContain(admin);
            writeFileSync(join(admin, 'user_controller.js'), 'export default class {}\n');
            await expect.poll(read, WAIT).toContain('"admin--user"');

            // On Linux, chokidar attaches to controllers/ asynchronously; a file written before that is never reported.
            await expect.poll(() => Object.keys(server.watcher.getWatched()), WAIT).toContain(join(dir, 'controllers'));
            writeFileSync(join(dir, 'controllers/new_controller.js'), 'export default class {}\n');
            await expect.poll(read, WAIT).toContain('"new"');

            writeFileSync(join(dir, 'controllers/greet_controller.js'), LAZY_GREET);
            await expect.poll(read, WAIT).toMatch(GREET_IS_LAZY);

            writeFileSync(join(dir, 'controllers.json'), '{ invalid');
            await expect.poll(read, WAIT).toContain('not valid JSON');
        } finally {
            await server.close();
        }
    });

    it('rsbuild', async () => {
        const { dir, admin } = stimulusApp();
        const out = join(dir, 'public/build');
        const read = (): string =>
            readdirSync(out, { recursive: true })
                .map(String)
                .filter((file) => file.endsWith('.js'))
                .map((file) => readFileSync(join(out, file), 'utf8'))
                .join('\n');

        const server = await rsbuildDev(
            dir,
            { app: join(dir, 'app.js') },
            {
                outputPath: out,
                publicPath: '/build/',
                stimulus: { controllersJson: join(dir, 'controllers.json'), controllersDirs: { admin } },
            },
            { dev: { writeToDisk: true } }
        );
        try {
            expect(read()).toContain('"greet"');
            expect(read()).not.toMatch(GREET_IS_LAZY);

            writeFileSync(join(admin, 'user_controller.js'), 'export default class {}\n');
            await expect.poll(read, WAIT).toContain('"admin--user"');

            writeFileSync(join(dir, 'controllers/new_controller.js'), 'export default class {}\n');
            await expect.poll(read, WAIT).toContain('"new"');

            writeFileSync(join(dir, 'controllers/greet_controller.js'), LAZY_GREET);
            await expect.poll(read, WAIT).toMatch(GREET_IS_LAZY);

            writeFileSync(join(dir, 'controllers.json'), '{ invalid');
            await expect.poll(read, WAIT).toContain('not valid JSON');
        } finally {
            await server.server.close();
        }
    });
});
