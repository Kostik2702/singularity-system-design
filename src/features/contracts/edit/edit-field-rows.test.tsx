import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, http, mount, newStore, rowButton } from '@/features/contracts/test-support';

afterEach(cleanup);

/**
 * A field block of three rows: the cells of a row come from memory while its inputs are the same and refresh when one
 * changes.
 */
async function openThree() {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
    [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
    {
      e1: [
        http('c1', {
          title: 'one',
          body: ['x', 'y', 'z'].map((name, i) => ({ id: `p_${i}`, name, type: 'string' })),
        }),
      ],
    },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return user;
}

function bodyRows() {
  return screen.getAllByRole('row').slice(1);
}

function nameOf(row: HTMLElement) {
  return (within(row).getByRole('textbox', { name: 'Field' }) as HTMLInputElement).value;
}

// At the edge the button gets `aria-disabled` instead of `disabled`, so that the focus stays on it
function enabled(row: HTMLElement, name: string) {
  return within(row).getByRole('button', { name }).getAttribute('aria-disabled') !== 'true';
}

describe('the field block: rows after reordering and removal', () => {
  it('the order buttons of a row follow its place: the first has no "Move up", the last no "Move down"', async () => {
    const user = await openThree();

    expect(bodyRows().map(nameOf)).toEqual(['x', 'y', 'z']);
    expect([enabled(bodyRows()[0]!, 'Move up'), enabled(bodyRows()[0]!, 'Move down')]).toEqual([
      false,
      true,
    ]);

    await user.click(within(bodyRows()[0]!).getByRole('button', { name: 'Move down' }));

    expect(bodyRows().map(nameOf)).toEqual(['y', 'x', 'z']);
    expect([enabled(bodyRows()[0]!, 'Move up'), enabled(bodyRows()[0]!, 'Move down')]).toEqual([
      false,
      true,
    ]);
    expect([enabled(bodyRows()[1]!, 'Move up'), enabled(bodyRows()[1]!, 'Move down')]).toEqual([
      true,
      true,
    ]);
    expect([enabled(bodyRows()[2]!, 'Move up'), enabled(bodyRows()[2]!, 'Move down')]).toEqual([
      true,
      false,
    ]);
  });

  it('removing the last row leaves the one before it without "Move down"', async () => {
    const user = await openThree();

    expect(enabled(bodyRows()[1]!, 'Move down')).toBe(true);
    await user.click(within(bodyRows()[2]!).getByRole('button', { name: /Delete field/ }));
    expect(bodyRows().map(nameOf)).toEqual(['x', 'y']);
    expect(enabled(bodyRows()[1]!, 'Move down')).toBe(false);
  });

  it('typing in a name changes the delete label of its row and leaves the others', async () => {
    const user = await openThree();

    await user.type(within(bodyRows()[1]!).getByRole('textbox', { name: 'Field' }), '2');
    expect(nameOf(bodyRows()[1]!)).toBe('y2');
    expect(within(bodyRows()[1]!).getByRole('button', { name: /y2/ })).toBeTruthy();
    expect(within(bodyRows()[0]!).getByRole('button', { name: /x/ })).toBeTruthy();
    expect(within(bodyRows()[2]!).getByRole('button', { name: /z/ })).toBeTruthy();
  });
});
