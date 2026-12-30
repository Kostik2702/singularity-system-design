import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ContractsFrameParts } from '@/common/types/features/contracts/contracts-screen';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { initI18n } from '@/i18n';
import { ContractsScreen } from './contracts-screen';
import { createEdge, frame, http, newStore, createNode, webApi } from './test-support';

beforeAll(() => initI18n('en'));
afterEach(cleanup);

const [nodes, edges] = webApi();
const edgeSelection: ContractSelection = { kind: 'edge', edgeId: 'e1' };
const chainSelection: ContractSelection = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };

/** The level the screen hands to the frame: the status bar picks the Esc hint from it. */
function mountSpy(store: ReturnType<typeof newStore>, selection: ContractSelection) {
  const seen: ContractsFrameParts[] = [];

  Element.prototype.scrollIntoView = vi.fn();
  render(
    <ContractsScreen
      store={store}
      selection={selection}
      onSelectionChange={vi.fn()}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={vi.fn(() => Promise.resolve({ copy: null }))}
      renderFrame={(parts) => {
        seen.push(parts);

        return frame(parts);
      }}
    />,
  );

  return () => seen[seen.length - 1]!;
}

function message(id: string): Contract {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
  } as Contract;
}

describe('the level of the contracts view for the Esc hint (SSD-537)', () => {
  it('edge: list is "list", an opened contract is "detail", Esc returns to "list"', async () => {
    const user = userEvent.setup();
    const last = mountSpy(
      newStore([...nodes], [...edges], { e1: [http('c1', { title: 'Token' })] }),
      edgeSelection,
    );

    await screen.findByTestId('contract-row');
    expect(last().level).toBe('list');
    await user.click(screen.getByRole('button', { name: /^Token/ }));
    expect(last().level).toBe('detail');
    await user.keyboard('{Escape}');
    expect(last().level).toBe('list');
  });

  it('chain: list is "list", an opened message is "detail"', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [
        createNode('s1', 'service', 'Order Service'),
        createNode('q', 'queue', 'Orders Queue'),
        createNode('s2', 'service', 'Billing'),
      ],
      [
        createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
        createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
      ],
      { e1: [message('m1')], e2: [message('m2')] },
    );
    const last = mountSpy(store, chainSelection);

    await screen.findByTestId('contract-row');
    expect(last().level).toBe('list');
    await user.click(
      screen.getByTestId('contract-row').querySelector<HTMLElement>('[data-row-key]')!,
    );
    expect(last().level).toBe('detail');
  });

  it('while the contracts load the level is "list"', async () => {
    const last = mountSpy(newStore([...nodes], [...edges], 'loading'), edgeSelection);

    await screen.findByTestId('contracts-view');
    expect(last().level).toBe('list');
  });
});
