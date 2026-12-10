import type { CopyEntry, Options, ResolvedCopyEntry, ResolvedOptions, ResolvedStimulusOptions } from '../types';
import * as path from 'node:path';
import { slash, trimTrailingSlash } from './paths';

/**
 * Whether `publicPath` points off the docroot: an absolute URL (`https://cdn/…`) or a
 * protocol-relative one (`//cdn/…`). Both need an explicit `manifestKeyPrefix` and must never
 * get the dev-server origin prepended.
 */
export function isAbsolutePublicPath(publicPath: string): boolean {
    return publicPath.includes('://') || publicPath.startsWith('//');
}

function normalizeBasePath(basePath: string | undefined, publicPath: string): string {
    if (!basePath) return '';
    if (isAbsolutePublicPath(basePath)) {
        throw new Error(
            `@symfony/reprise: "basePath" must be a path (e.g. "/myapp"), not a URL (${basePath}). ` +
                'To serve the built files from another host, set "publicPath" to that URL instead.'
        );
    }
    if (isAbsolutePublicPath(publicPath)) {
        throw new Error(
            `@symfony/reprise: "basePath" cannot be combined with an absolute "publicPath" (${publicPath}). ` +
                'Put the sub-directory in the "publicPath" URL instead.'
        );
    }
    const trimmed = slash(basePath).replace(/^\/+|\/+$/g, '');
    return trimmed ? `/${trimmed}` : '';
}

function normalizeIntegrity(integrity: Options['integrity']): ResolvedOptions['integrity'] {
    if (!integrity?.enabled) return undefined;
    return { algorithms: integrity.algorithms?.length ? [...integrity.algorithms] : ['sha384'] };
}

function normalizeCopyTo(to: string): string {
    // Drop leading `./`|`/` and trailing `/`: they corrupt the manifest key and make Rollup reject
    // a relative-looking emitted fileName.
    const normalized = path.posix.normalize(slash(to));
    return normalized
        .replace(/^\.?\/+/, '')
        .replace(/^\.$/, '')
        .replace(/\/+$/, '');
}

function normalizeCopy(copy: CopyEntry[] | undefined, cwd: string): ResolvedCopyEntry[] {
    if (!copy) return [];
    return copy.map((entry) => ({
        from: path.isAbsolute(entry.from) ? entry.from : path.join(cwd, entry.from),
        to: normalizeCopyTo(entry.to),
        pattern: entry.pattern ?? /.*/,
        includeSubdirectories: entry.includeSubdirectories ?? true,
        hash: entry.hash ?? true,
    }));
}

function normalizeStimulus(stimulus: Options['stimulus'], cwd: string): ResolvedStimulusOptions | undefined {
    if (!stimulus) return undefined;
    const raw = typeof stimulus === 'string' ? { controllersJson: stimulus } : stimulus;
    const controllersJson = path.isAbsolute(raw.controllersJson)
        ? raw.controllersJson
        : path.join(cwd, raw.controllersJson);
    if (raw.controllersDir && raw.controllersDirs)
        throw new Error(
            '@symfony/reprise: the Stimulus options "controllersDir" and "controllersDirs" cannot be used together. ' +
                'Set the "" key of "controllersDirs" instead of "controllersDir".'
        );
    const dirs = {
        '': raw.controllersDir || path.join(path.dirname(controllersJson), 'controllers'),
        ...raw.controllersDirs,
    };
    const controllersDirs = Object.fromEntries(
        Object.entries(dirs).map(([prefix, dir]) => [prefix, path.isAbsolute(dir) ? dir : path.join(cwd, dir)])
    );
    return { controllersJson, controllersDirs };
}

export function normalizeOptions(options: Options | undefined, cwd: string): ResolvedOptions {
    let outputPath = options?.outputPath ?? 'public/build';
    outputPath = path.isAbsolute(outputPath) ? outputPath : path.join(cwd, outputPath);

    let metadataPath = options?.metadataPath ?? outputPath;
    metadataPath = path.isAbsolute(metadataPath) ? metadataPath : path.join(cwd, metadataPath);

    const publicPath = `${trimTrailingSlash(options?.publicPath ?? '/build/')}/`;

    let manifestKeyPrefix = options?.manifestKeyPrefix ?? null;
    if (manifestKeyPrefix === null) {
        if (isAbsolutePublicPath(publicPath)) {
            throw new Error(
                `@symfony/reprise: cannot derive "manifestKeyPrefix" from an absolute "publicPath" (${publicPath}). ` +
                    'Set "manifestKeyPrefix" explicitly (e.g. "build/").'
            );
        }
        manifestKeyPrefix = publicPath.replace(/^\//, '');
    } else if (manifestKeyPrefix !== '') {
        manifestKeyPrefix = `${trimTrailingSlash(manifestKeyPrefix)}/`;
    }

    // The bundler and the manifest values need the full browser path; entrypoints.json references do not
    // (Packages adds the base path when rendering the tags), so it is kept apart and stripped back there.
    const basePath = normalizeBasePath(options?.basePath, publicPath);

    return {
        outputPath,
        metadataPath,
        publicPath: basePath ? `${basePath}/${publicPath.replace(/^\/+/, '')}` : publicPath,
        basePath,
        manifestKeyPrefix,
        devServerOrigin: options?.devServerOrigin ? trimTrailingSlash(options.devServerOrigin) : undefined,
        stimulus: normalizeStimulus(options?.stimulus, cwd),
        integrity: normalizeIntegrity(options?.integrity),
        copy: normalizeCopy(options?.copy, cwd),
    };
}

export function resolvePublicPath(publicPath: string, devOrigin: string | null): string {
    if (!devOrigin || isAbsolutePublicPath(publicPath)) return publicPath;
    return `${trimTrailingSlash(devOrigin)}${publicPath}`;
}
