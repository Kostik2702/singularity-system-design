import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  http,
  mount,
  newStore,
  contractsDocOf,
  newQueueStore,
} from '@/features/contracts/test-support';
import { edgeSelection, list, message } from './testing/contract-list';

afterEach(cleanup);

describe('order and filter', () => {
  const three = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { title: 'Alpha' }),
          http('c2', { title: 'Beta' }),
          http('c3', { title: 'Gamma' }),
        ],
      },
    );

  it('"Move down" moves the contract, it is a history step', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2', 'c1', 'c3']);
    act(() => store.getState().undo());
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1', 'c2', 'c3']);
  });

  it('the filter hides rows without the text and makes no history step', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await user.type(await screen.findByLabelText('Filter'), 'bet');
    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
    await user.clear(screen.getByLabelText('Filter'));
    expect(screen.getAllByTestId('contract-row')).toHaveLength(3);
    await user.type(screen.getByLabelText('Filter'), 'zzz');
    expect(screen.queryAllByTestId('contract-row')).toHaveLength(0);
    expect(screen.getByText('Nothing found')).toBeTruthy();
  });
});

describe('"Move up"/"Move down" moves a row with an id past a neighbouring row without an id', () => {
  const store3 = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const shape = (store: EditorStore) =>
    list(store).map((contract) =>
      contract === null || typeof contract !== 'object'
        ? contract
        : (contract['id'] ?? 'obj-no-id'),
    );
  const press = async (
    user: ReturnType<typeof userEvent.setup>,
    at: number,
    name: 'Move up' | 'Move down',
  ) => {
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[at]!).getByRole('button', { name }));
  };

  it('[null, c1, c2]: "Move up" on c1 → [c1, null, c2], one command, Undo brings it back', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('c1'), http('c2')]);

    mount(store, edgeSelection);
    const before = JSON.stringify(contractsDocOf(store));

    await press(user, 1, 'Move up');
    expect(shape(store)).toEqual(['c1', null, 'c2']);
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('[c1, 0, c2]: "Move down" on c1 → [0, c1, c2]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual([0, 'c1', 'c2']);
  });

  it('[c1, 0, c2]: "Move up" on c2 → [c1, c2, 0]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', 0]);
  });

  it('[c1, {no id}, c2]: "Move down" on c1 keeps the object without an id and its data', async () => {
    const user = userEvent.setup();
    const bare = { kind: 'http', method: 'GET', path: '/noid' };
    const store = store3([http('c1'), bare, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['obj-no-id', 'c1', 'c2']);
    expect(list(store)[0]).toEqual(bare);
  });

  it('[null, c1, c2]: "Move down" on c1 still swaps c1 and c2 (a plain neighbour)', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('c1'), http('c2')]);

    mount(store, edgeSelection);
    await press(user, 1, 'Move down');
    expect(shape(store)).toEqual([null, 'c2', 'c1']);
  });

  it('a row without an id still has no buttons, c1/c2 without rows lacking an id behave as before', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), http('c2')]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['c2', 'c1']);
  });
});

describe('the index of a neighbour without an id is its position in the edge array', () => {
  const store3 = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const shape = (store: EditorStore) =>
    list(store).map((contract) =>
      contract === null || typeof contract !== 'object'
        ? contract
        : (contract['id'] ?? 'obj-no-id'),
    );
  const press = async (
    user: ReturnType<typeof userEvent.setup>,
    at: number,
    name: 'Move up' | 'Move down',
  ) => {
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[at]!).getByRole('button', { name }));
  };

  it('[c1,null,null,c2]: Up c2 twice → [c1,null,c2,null] → [c1,c2,null,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null, null, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual(['c1', null, 'c2', null]);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', null, null]);
  });

  it('[c1,7,"s",bare,c2]: Up c2 x3, Down x1 keeps the order and data of the rows without an id', async () => {
    const user = userEvent.setup();
    const bare = { form: 'http', method: 'GET', path: '/noid' };
    const store = store3([http('c1'), 7, 's', bare, http('c2')]);

    mount(store, edgeSelection);
    await press(user, 4, 'Move up');
    expect(shape(store)).toEqual(['c1', 7, 's', 'c2', 'obj-no-id']);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual(['c1', 7, 'c2', 's', 'obj-no-id']);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual(['c1', 'c2', 7, 's', 'obj-no-id']);
    await press(user, 1, 'Move down');
    expect(shape(store)).toEqual(['c1', 7, 'c2', 's', 'obj-no-id']);
    expect(list(store)[4]).toEqual(bare);
  });

  it('one command per press: Undo restores byte for byte, Redo repeats', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), 0, http('c2')]);

    mount(store, edgeSelection);
    const before = JSON.stringify(contractsDocOf(store));

    await press(user, 2, 'Move up');
    const after = JSON.stringify(contractsDocOf(store));

    expect(shape(store)).toEqual(['c1', 'c2', 0]);
    act(() => store.getState().undo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    act(() => store.getState().redo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(after);
  });

  it('a neighbour with a real id "#2" goes by the id branch: [null,#2,c1] Up c1 → [null,c1,#2]', async () => {
    const user = userEvent.setup();
    const store = store3([null, http('#2'), http('c1')]);

    mount(store, edgeSelection);
    await press(user, 2, 'Move up');
    expect(shape(store)).toEqual([null, 'c1', '#2']);
  });

  it('a neighbour with a real id "#0": [c1,#0,null] Down c1 → [#0,c1,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), http('#0'), null]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual(['#0', 'c1', null]);
  });

  it('indexes are recounted after a deletion: [c1,null,c2,null,c3] Delete c1, Up c3 → [null,c2,c3,null]', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null, http('c2'), null, http('c3')]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(shape(store)).toEqual([null, 'c2', null, 'c3']);
    await press(user, 3, 'Move up');
    expect(shape(store)).toEqual([null, 'c2', 'c3', null]);
  });

  it('[c1,null]: Down c1 → [null,c1]; c1 now has only Up', async () => {
    const user = userEvent.setup();
    const store = store3([http('c1'), null]);

    mount(store, edgeSelection);
    await press(user, 0, 'Move down');
    expect(shape(store)).toEqual([null, 'c1']);
    const rows = await screen.findAllByTestId('contract-row');
    const down = within(rows[1]!).getByRole('button', { name: 'Move down' }) as HTMLButtonElement;
    const up = within(rows[1]!).getByRole('button', { name: 'Move up' }) as HTMLButtonElement;

    expect(down.getAttribute('aria-disabled')).toBe('true');
    expect(up.getAttribute('aria-disabled')).toBeNull();
  });

  it('rows without an id have no Up/Down buttons (control: a row with an id has), the data stays', async () => {
    const store = store3([null, 0, { form: 'http', path: '/x' }, http('c1')]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    for (const i of [0, 1, 2]) {
      for (const name of ['Move up', 'Move down']) {
        expect(within(rows[i]!).queryAllByRole('button', { name })).toHaveLength(0);
      }
    }

    expect(within(rows[3]!).queryAllByRole('button', { name: 'Move up' })).toHaveLength(1);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a queue with groups apart [x1(soap), m1, null]: Down on x1 in the "other" group → [m1,null,x1]', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [
        { id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract,
        message('m1', 'm1'),
        null as never,
      ],
      [],
    );

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const index = rows.findIndex(
      (row) =>
        within(row).queryAllByRole('button', { name: 'Move down' }).length > 0 &&
        row.textContent?.includes('Old'),
    );

    expect(index).toBeGreaterThanOrEqual(0);
    await user.click(within(rows[index]!).getByRole('button', { name: 'Move down' }));
    expect(shape(store)).toEqual(['m1', null, 'x1']);
  });
});
