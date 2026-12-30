import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { http, mount, newStore, webApi } from '@/features/contracts/test-support';

afterEach(cleanup);

const selection = { kind: 'edge', edgeId: 'e1' } as const;

function status(): HTMLElement {
  return screen.getByRole('status');
}

function scrolled(): HTMLElement {
  return screen.getByTestId('contracts-view').parentElement as HTMLElement;
}

async function removeOpenContractFromOutside() {
  const user = userEvent.setup();
  const [nodes, edges] = webApi();
  const contracts = { e1: [http('c1', { title: 'Token' }), http('c2', { title: 'Refresh' })] };
  const store = newStore([...nodes], [...edges], contracts);

  mount(store, selection);
  await user.click(await screen.findByRole('button', { name: /^Refresh/ }));
  scrolled().scrollTop = 120;

  act(() => {
    store.getState().dispatch({ type: 'removeContract', edgeId: 'e1', contractId: 'c2' });
  });

  await waitFor(() => expect(status().textContent).toContain('Contract deleted'));

  return user;
}

describe('the open contract is removed from outside', () => {
  it('lets the next opened contract be announced', async () => {
    const user = await removeOpenContractFromOutside();

    await user.click(screen.getByRole('button', { name: /^Token/ }));

    expect(status().textContent).toContain('Contract opened: Token');
  });

  it('shows the list from its start', async () => {
    await removeOpenContractFromOutside();

    expect(scrolled().scrollTop).toBe(0);
  });
});
