import { defineConfig } from 'vitest/config';

// Scope is chosen by the scripts: `npm test` -> --dir src, `npm run test:integration` -> --dir tests.
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['**/*.test.{ts,tsx}'],
    // Registers the contract commands of the store, which in the app the chunk of the contracts registers (NFR-07).
    setupFiles: ['./src/editor/core/vitest-setup.ts'],
  },
});
