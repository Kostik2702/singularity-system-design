import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  // The vitest setup file registers the contract commands in the module graph of the test file; a fresh graph starts as
  // the first load of the app does, without them.
  vi.resetModules();
});

it('evaluating the chunk of the session registers the contract commands of the store', async () => {
  const support = await import('@/editor/core/test-support');
  const { store } = support.readyStore();
  const command = { type: 'addContract', edgeId: 'web', contract: support.http('h3') } as const;

  const refused = store.getState().dispatch(command);

  expect(refused.ok).toBe(false);

  if (!refused.ok) {
    expect(refused.error.code).toBe('contracts_unavailable');
  }

  await import('@/features/editor/screen/session-contracts');
  expect(store.getState().dispatch(command).ok).toBe(true);
  expect(support.contractsOfEdge(store, 'web').map((contract) => contract['id'])).toEqual([
    'h1',
    'h2',
    'h3',
  ]);
});
