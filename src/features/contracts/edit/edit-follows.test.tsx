import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import { createEdge, http, mount, newStore, rowButton } from '@/features/contracts/test-support';

afterEach(cleanup);

/** Mounts the only contract of the link and opens its editor. */
async function openEditor(contract: Contract, type = 'http', target = 'service') {
  const user = userEvent.setup();
  const store = newStore(
    [createNode('a', 'service', 'Orders'), createNode('b', target, 'Target')],
    [createEdge({ id: 'e1', type, from: 'a', to: 'b' })],
    { e1: [contract] },
  );

  mount(store, { kind: 'edge', edgeId: 'e1' });
  await user.click(rowButton(await screen.findByTestId('contract-row')));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return { user, store };
}

const message = {
  id: 'm1',
  form: 'async',
  name: 'Paid',
  channel: 'billing',
  direction: 'forward',
} as Contract;

describe('the last part of a block', () => {
  it('stays put on "Move down", with no undo step and no message', async () => {
    const body = ['x', 'y'].map((name) => ({ id: `p_${name}`, name, type: 'string' }));
    const { user, store } = await openEditor(http('c1', { body }));
    const [, , last] = screen.getAllByRole('row');
    const cells = within(last ?? document.body);

    const heard = screen.getByRole('status').textContent;

    await user.click(cells.getByRole('button', { name: 'Move down' }));

    expect((cells.getByRole('textbox', { name: 'Field' }) as HTMLInputElement).value).toBe('y');
    expect(store.getState().canUndo).toBe(false);
    expect(screen.getByRole('status').textContent).toBe(heard);
  });
});

describe('height of the text areas of the editor', () => {
  it('gives an example four rows and a description three', async () => {
    await openEditor(http('c1'));

    const example = screen.getByRole('textbox', { name: 'Request body example' });
    const description = screen.getByRole('textbox', { name: 'Behavior' });

    expect(example.getAttribute('rows')).toBe('4');
    expect(description.getAttribute('rows')).toBe('3');
  });
});

describe('the form of an open message follows the node at the end of the link', () => {
  it.each([
    ['service', 'queue', 'Role of Orders'],
    ['queue', 'service', 'Direction'],
  ])('a %s that becomes a %s brings "%s"', async (before, after, control) => {
    const { store } = await openEditor(message, 'async', before);

    expect(screen.queryByRole('group', { name: control })).toBeNull();

    act(() => {
      store.getState().dispatch({ type: 'updateNode', id: 'b', patch: { type: after } });
    });

    expect(screen.queryByRole('group', { name: control })).not.toBeNull();
  });
});
