import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setLanguage } from '@/i18n';
import { mount } from '@/features/contracts/test-support';
import {
  blockedStore,
  confirmStartOver,
  corruptBlock,
  focusOutside,
  readHost,
  tryAgain,
} from './testing/blocked-store';

afterEach(async () => {
  cleanup();
  document.body.replaceChildren();
  await act(() => setLanguage('en'));
});

const selection = { kind: 'edge', edgeId: 'e1' } as const;

function status(): HTMLElement {
  return screen.getByRole('status');
}

async function mountRefusedAgain(onStartOver: () => Promise<null> = () => Promise.resolve(null)) {
  const user = userEvent.setup();
  const store = blockedStore();
  const host = readHost(store);

  mount(store, selection, { onRetry: host.onRetry, onStartOver });
  await tryAgain(user);
  host.refuse();
  await waitFor(() => expect(status().textContent).toContain('still could not be read'));

  return { user, store };
}

describe('focus after "Try again"', () => {
  it('goes to the first row when the read succeeds, wherever the focus was moved', async () => {
    const user = userEvent.setup();
    const store = blockedStore();
    const host = readHost(store);

    mount(store, selection, { onRetry: host.onRetry });
    await tryAgain(user);
    focusOutside();
    host.succeed();

    expect(document.activeElement?.getAttribute('data-row-key')).toBe('e1/c1');
  });

  it('does not say "still blocked" again for the same refusal in another language', async () => {
    await mountRefusedAgain();
    const outside = focusOutside();

    await act(() => setLanguage('uk'));

    expect(status().textContent).toBe('');
    expect(document.activeElement).toBe(outside);
  });

  it('stays on "Start over" when its failure lands together with a new refusal', async () => {
    let fail = (): void => {};
    const onStartOver = () =>
      new Promise<null>((resolve) => {
        fail = () => resolve(null);
      });
    const { user, store } = await mountRefusedAgain(onStartOver);

    await confirmStartOver(user);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    await act(async () => {
      fail();
      // Let the failure ask for the focus first, so that one render carries both
      await new Promise((resolve) => setTimeout(resolve));
      const token = store.getState().beginContractsLoad();

      store.getState().settleContractsLoad(token, { kind: 'blocked', block: corruptBlock() });
    });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Start over' }));
  });
});
