import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLanguage } from '@/i18n';
import { http, mount, newStore, webApi } from './test-support';

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await act(() => setLanguage('en'));
});

const [nodes, edges] = webApi();

function status() {
  return screen.getByRole('status');
}

const selection = { kind: 'edge', edgeId: 'e1' } as const;

describe('смена языка в виде контрактов (SSD-900)', () => {
  it('прежнее объявление убирается вместе со сменой языка', async () => {
    mount(newStore([...nodes], [...edges], { e1: [http('c1'), http('c2')] }), selection);
    await waitFor(() => expect(status().textContent).not.toBe(''));
    await act(() => setLanguage('uk'));
    expect(status().textContent).toBe('');
  });

  it('«Контракт удалён» при смене языка не объявляется снова, фокус и прокрутка на месте', async () => {
    const store = newStore([...nodes], [...edges], { e1: [http('c1')] });

    mount(store, selection);
    const row = await waitFor(() => {
      const element = document.querySelector<HTMLElement>('[data-row-key]');

      expect(element).not.toBeNull();

      return element!;
    });

    act(() => row.click());
    await screen.findByRole('button', { name: /back to list/i });

    act(() => {
      store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c1' });
    });

    await waitFor(() => expect(status().textContent).toMatch(/deleted/i));
    const outside = document.body.appendChild(document.createElement('button'));

    outside.focus();
    const view = screen.getByTestId('contracts-view').parentElement!;

    view.scrollTop = 40;
    await act(() => setLanguage('uk'));
    expect(status().textContent).toBe('');
    expect(document.activeElement).toBe(outside);
    expect(view.scrollTop).toBe(40);
    outside.remove();
  });
});
