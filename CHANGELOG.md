# CHANGELOG

## 1.7.0

- Log a warning when `strict_mode` is `false` and `entrypoints.json` or a requested entry is missing, instead of silently rendering nothing

## 1.6.0

- Add `basePath` option for an app served from a sub-directory (`https://example.com/myapp/`): the bundler output, the `manifest.json` values and the dev-server URLs get `/myapp/build/`, while the `entrypoints.json` references stay `build/…` so Symfony's asset package adds the base path only once

## 1.5.0

- Add support for Twig 4

## 1.4.0

- Add `controllersDirs` Stimulus option to register local controllers from more directories on top of the default one, each key prefixing the identifiers of its directory's controllers (`admin` turns `user_controller.js` into `admin--user`)

## 1.3.0

- Dispatch `RenderAssetTagEvent` for `<link rel="modulepreload">` tags too (new `modulepreload` type: `RenderAssetTagEvent::TYPE_MODULEPRELOAD`, `isModulepreload()`)
- Give `<link rel="modulepreload">` tags the `nonce` passed to the script tags through `attributes` or `script_attributes`, and copy each tag's nonce onto its HTTP `Link:` preload header, so modulepreload no longer gets blocked under a nonce-based CSP
- Reload the page in dev when a local controller or its `stimulusFetch: 'lazy'` comment is added or removed, or when `controllers.json` changes
- Register local Stimulus controllers with a `.jsx` or `.tsx` extension, like Webpack Encore did

## 1.2.0

- Add `metadataPath` option to write `entrypoints.json` and `manifest.json` to a directory separate from `outputPath`

## 1.1.3

- Properly support CSS entries: an entry pointing straight at a stylesheet builds to CSS only, with no `<script>` tag and no JavaScript file listed in `entrypoints.json` or `manifest.json`

## 1.1.0

- Add support for the top-level `input` option in dev mode, added in Vite 8.2

## 1.0.0

Stable release! 🎉

## 0.8.0

- Add a per-entry `hash` option to `copy` (default `true`): with `hash: false` the file is emitted at its logical path instead of a content-hashed one, and the hash moves to the `manifest.json` value as a `?<contenthash>` query string
- Support an empty `to` on a `copy` entry, emitting the files at the root of `outputPath`

## 0.7.0

- Add the `RenderAssetTagEvent`, dispatched before each rendered `<script>`/`<link>` (including the injected dev client and React preamble), so listeners can add, change or remove attributes such as a CSP nonce

## 0.6.0

- Add a per-call `attributes` argument to the `reprise_entry_script_tags()` and `reprise_entry_link_tags()` Twig functions
- Add the `reprise_entry_exists()` Twig function
- Add support for multiple named builds via the `builds` config and a `build` argument on the Twig functions

## 0.5.0

- Require Vite `^7.0` or `^8.0`; Vite 7 is now the minimum supported version
- Require Rsbuild `^1.7` or `^2.0`; Rsbuild 1.7 is now the minimum supported version

## 0.4.0

- Support React Fast Refresh (HMR) with Vite by rendering the `@vitejs/plugin-react` preamble in dev

## 0.3.0

- Fix an entry's CSS being silently dropped under Vite when the entry is emitted as a facade chunk (a top-level `await` in an entry also imported by another entry)
- Prefer `build.rolldownOptions` over the deprecated `build.rollupOptions` (rolldown-vite / Vite 8)

## 0.2.0

- Update Unplugin from ^2.3.4 to ^3.3.0
- Rsbuild support now runs on unplugin's `createRsbuildPlugin`
- Fix the Rsbuild dev server to target `localhost` instead of a hardcoded `127.0.0.1`

## 0.1.0

- Initial release
