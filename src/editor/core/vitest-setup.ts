import { beforeAll } from 'vitest';

// In the app the contracts chunk registers the contract commands of the store; tests get them here.
// A dynamic import in a hook: a static one would cache the model before the `vi.mock` calls of the
// test file take effect. The test of the empty registry loads a fresh module graph.
beforeAll(async () => {
  await import('./contract-commands');
});
