import { configDefaults, defineConfig } from 'vitest/config';
import { PATH_ALIASES } from './path-aliases.ts';

// Scope is chosen by the scripts: `npm test` -> --dir src, `npm run test:integration` -> --dir tests.
export default defineConfig({
  resolve: { alias: PATH_ALIASES },
  test: {
    environment: 'jsdom',
    // Above the wait limit of Testing Library, so that a wait that runs out says what it did not find.
    testTimeout: 15_000,
    include: ['**/*.test.{ts,tsx}'],
    // Browser measurements unpack stale source copies into test-results; their tests must not run here.
    exclude: [...configDefaults.exclude, 'test-results/**'],
    // Registers the contract commands of the store, which in the app the chunk of the contracts registers,
    // and the ru and uk strings, which the app loads as separate chunks: tests switch the language without waiting.
    setupFiles: ['./src/editor/core/vitest-setup.ts', './src/i18n/vitest-setup.ts'],
  },
});
