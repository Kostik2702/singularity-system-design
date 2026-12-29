// Vite and Vitest do not read `paths` for a file outside the `include` of tsconfig.json, as tests/ is.
import { fileURLToPath } from 'node:url';
import tsconfig from './tsconfig.paths.json' with { type: 'json' };

/** The `paths` of tsconfig.paths.json as `resolve.alias` of Vite, so that they are written once. */
export const PATH_ALIASES = Object.fromEntries(
  Object.entries(tsconfig.compilerOptions.paths).flatMap(([pattern, targets]) =>
    targets.map((target) => [
      pattern.replace('/*', ''),
      fileURLToPath(new URL(target.replace('/*', ''), import.meta.url)),
    ]),
  ),
);
