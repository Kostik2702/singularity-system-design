import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import { http, mount, newStore, webApi } from './test-support';

vi.mock('@/i18n/locales/contracts/uk.json', () => ({
  get default(): never {
    throw new Error('refused');
  },
}));

const [nodes, edges] = webApi();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the contracts file is refused', () => {
  it('the view and a second entry into it are in English, the reason is in the console', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await setLanguage('uk');
    const store = newStore([...nodes], [...edges], { e1: [http('c1')] });

    for (const times of [1, 2]) {
      mount(store, { kind: 'edge', edgeId: 'e1' }, { language: 'uk' });
      expect(await screen.findByRole('button', { name: /back to diagram/i })).toBeTruthy();
      // `mount` re-runs `init`, so on the second entry the listener of the language reports the same read too
      const told = logged.mock.calls.filter(([message]) => String(message).includes('"uk"'));

      expect(told.length).toBeGreaterThanOrEqual(times);
      cleanup();
    }
  });
});
