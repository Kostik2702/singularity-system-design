import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { edge, mount, newStore, node } from './test-support';

afterEach(cleanup);

/** Both connections publish `OrderCreated`: the chain has no shared message. */
function store(first: string, second: string) {
  const message = (id: string, direction: 'forward' | 'backward', description: string) =>
    ({ id, form: 'async', name: 'OrderCreated', direction, description }) as Contract;

  return newStore(
    [
      node('s1', 'service', 'Orders'),
      node('q', 'queue', 'events'),
      node('s2', 'service', 'Billing'),
    ],
    [
      edge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      edge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1: [message('m1', 'forward', first)], e2: [message('m2', 'backward', second)] },
  );
}

const chain = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] } as const;
const openers = () => screen.queryAllByRole('button', { name: /^(Contracts|Open on connection) / });

describe('empty chain (FR-81)', () => {
  it('differing descriptions: the warning holds the only two buttons', async () => {
    const onSelectionChange = vi.fn();

    mount(store('x', 'y'), chain, { onSelectionChange });
    const note = await screen.findByTestId('contracts-chain-conflicts');

    expect(note.textContent).toContain('1 message matches by name but is described differently');
    const buttons = within(note).getAllByRole('button');

    expect(buttons.map((b) => b.textContent)).toEqual([
      'Contracts Orders — events',
      'Contracts events — Billing',
    ]);
    expect(openers()).toEqual(buttons);
    await userEvent.setup().click(buttons[1]!);
    expect(onSelectionChange).toHaveBeenCalledWith({ kind: 'edge', edgeId: 'e2' });
  });

  it('the same description: no warning, the two buttons stay in the empty state', async () => {
    mount(store('x', 'x'), chain);
    const empty = await screen.findByTestId('contracts-empty');

    expect(screen.queryByTestId('contracts-chain-conflicts')).toBeNull();
    expect(within(empty).getAllByRole('button')).toEqual(openers());
    expect(openers()).toHaveLength(2);
  });
});
