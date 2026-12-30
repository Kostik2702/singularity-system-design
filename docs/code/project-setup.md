# Project setup

How the checks of the project are set up: the rules of the linter, the limit of the first load and the runs of
Playwright. The layers and their dependencies are described in [process.md](../process.md).

## Rule `local/no-literal-of-constant`

`eslint-rules/no-literal-of-constant/index.js`

- A string that a map of constants holds is not written again: it is taken from the map.
- Which map a string belongs to is decided by the type expected at its place. The same word in an unrelated list of
  values, a name of a field or a text stays as it is.
- The maps are those of the options (the files of `src/common/constants`) and the `const NAME = { … } as const` maps
  of the linted file.
- The rule needs type information: `languageOptions.parserOptions.projectService`.

## Size of the first load

`scripts/check-index-size.mjs`, run by `npm run check:size`. The requirement is in
[contracts/requirements.md](../contracts/requirements.md).

- Measured: the gzip size of the entry chunk `index` plus the larger of the translation files `ru` and `uk`. The
  translation counts because the limit was approved when `ru` and `uk` were inside `index`.
- The limit is 328.57 kB: `index` after the contracts work (318.57) plus 10 kB of room for `poc` to grow.
  1 kB is 1000 bytes, as in the report of vite.
- The script runs `vite build` and finds the entry in `dist/index.html` (`<script type="module" src=...>`), not by a
  mask of the name.
- The gzip numbers are taken from the report of the build, because the budget and the measurements of the testers are
  given in them. `zlib.gzipSync` counts differently (315.58 against 318.54 at commit 6c81170).
- The translation files are found in the manifest of the build (the key is the path of the source): by name they
  cannot be told from `locales/contracts`, which has `ru` and `uk` too.

## Playwright runs

### `playwright.config.ts`

- Measurements (time, heap, bundle size) are a project of their own, `measure`: in CI they run in a separate job with
  one worker, on a machine without other tests.
- The set is chosen by the file name: `nfr-*.spec.ts` in any folder and `performance.spec.ts`. The other project
  ignores the same pattern, so every spec belongs to exactly one of the two, and `npm run test:e2e` without
  `--project` runs both.
- The project name `chromium` is also a part of the snapshot file names.

### `playwright.nfr-prod.config.ts`

`npx playwright test -c playwright.nfr-prod.config.ts`

- The absolute time limits of the contracts view (`nfr-time-entry`, `nfr-time-edge200`, `nfr-time-prod`) are measured
  on a production build of the web (`vite build` + `vite preview`), not on the dev server: in dev React is about ten
  times slower. The relative limits are measured in dev.
- The port is 1489, since 1420 is taken by the dev server of the main config. `NFR_PROD_PORT` is for a private copy.
- The build goes to `NFR_PROD_DIST` (by default inside `test-results/`, outside git), so that another `vite build`
  into `dist/` does not wipe the files under a running preview.
- One worker: parallel series spoil the measurements.
