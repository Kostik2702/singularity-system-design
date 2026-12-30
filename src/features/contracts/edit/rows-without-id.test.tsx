import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  focusRow,
  http,
  mount,
  newStore,
  rowButton,
  contractsDocOf,
} from '@/features/contracts/test-support';
import { edgeSelection, list, openDetail } from './testing/contract-list';

afterEach(cleanup);

describe('a contract without an id in the file (null, non-object) has no "Duplicate" or "Delete contract"', () => {
  const unknownStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: records as Contract[],
      },
    );
  const names = ['Duplicate', 'Delete contract'];

  for (const bad of [null, 0, 'x', { kind: 'http', method: 'GET', path: '/noid' }]) {
    it(`${JSON.stringify(bad)} in the list and the detail: neither button, the neighbour has them`, async () => {
      const user = userEvent.setup();

      mount(unknownStore([bad, http('c1', { title: 'One' })]), edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');

      expect(within(rows[0]!).queryByTestId('row-actions')).toBeNull();

      for (const name of names) {
        expect(within(rows[0]!).queryByRole('button', { name })).toBeNull();
        expect(within(rows[1]!).getByRole('button', { name })).toBeTruthy();
      }

      await user.click(rowButton(rows[0]!));
      await screen.findByTestId('contracts-view');
      expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Delete contract' })).toBeNull();
    });
  }

  it('a plain contract: the detail has both buttons (control)', async () => {
    const user = userEvent.setup();

    mount(unknownStore([http('c1', { title: 'One' })]), edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delete contract' })).toBeTruthy();
  });

  it('an object of an unknown form with an id: the buttons stay, duplication works', async () => {
    const user = userEvent.setup();
    const store = unknownStore([{ id: 'x1', form: 'soap', title: 'Old' }]);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    expect(within(row).getByRole('button', { name: 'Delete contract' })).toBeTruthy();
    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store)).toHaveLength(2);
  });
});

describe('a contract without an id has no "Move up" or "Move down", Delete/Backspace and arrows publish nothing', () => {
  const noId = [null, 0, 'x', { kind: 'http', method: 'GET', path: '/noid' }];
  const mixed = (bad: unknown) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [bad, http('c1', { title: 'One' }), http('c2', { title: 'Two' })] as Contract[] },
    );

  for (const bad of noId) {
    it(`${JSON.stringify(bad)}: no "Move up" or "Move down" buttons, the neighbour with an id has them`, async () => {
      mount(mixed(bad), edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');

      for (const name of ['Move up', 'Move down']) {
        expect(within(rows[0]!).queryByRole('button', { name })).toBeNull();
        expect(within(rows[1]!).getByRole('button', { name })).toBeTruthy();
      }
    });

    it(`${JSON.stringify(bad)}: Delete, Backspace and arrows leave the list as it is, no command`, async () => {
      const user = userEvent.setup();
      const store = mixed(bad);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(contractsDocOf(store));

      await focusRow(rows[0]!);
      await user.keyboard('{Delete}{Backspace}{ArrowDown}');
      rowButton(screen.getAllByTestId('contract-row')[0]!).focus();
      await user.keyboard('{ArrowUp}');
      expect(JSON.stringify(contractsDocOf(store))).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }

  it('a row with an id: Down changes the order, Delete deletes (control)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })] },
    );

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2', 'c1']);
    rowButton(screen.getAllByTestId('contract-row')[0]!).focus();
    await user.keyboard('{Delete}');
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1']);
  });
});

describe('a row without an id and a contract with the id "#N" are different rows (key, Delete, arrows)', () => {
  const hashStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const keysOnScreen = () =>
    [...document.querySelectorAll<HTMLElement>('[data-row-key]')].map(
      (element) => element.dataset['rowKey'],
    );

  it('[null, {id:"#0"}]: the data-row-key of the two rows differs', async () => {
    mount(hashStore([null, http('#0', { title: 'Hash' })]), edgeSelection);
    await screen.findAllByTestId('contract-row');
    const keys = keysOnScreen();

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
  });

  it('[{id:"#1"}, 0, {id:"#1x"}]: the keys on screen are unique', async () => {
    mount(hashStore([http('#1'), 0, http('#1x')]), edgeSelection);
    await screen.findAllByTestId('contract-row');
    expect(new Set(keysOnScreen()).size).toBe(3);
  });

  for (const key of ['{Delete}', '{Backspace}']) {
    it(`${key} on the row "#0" after a null row: deletes it by one command, Undo brings it back`, async () => {
      const user = userEvent.setup();
      const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(contractsDocOf(store));

      await focusRow(rows[1]!);
      await user.keyboard(key);
      expect(list(store).map((contract) => (contract as { id?: unknown } | null)?.id)).toEqual([
        undefined,
        'c1',
      ]);
      expect(list(store)[0]).toBeNull();
      expect(store.getState().canUndo).toBe(true);
      act(() => store.getState().undo());
      expect(JSON.stringify(contractsDocOf(store))).toBe(before);
      expect(store.getState().canUndo).toBe(false);
    });
  }

  it('Delete on a null row next to contract "#0": nothing (removeRow guard: a row without an id publishes no command)', async () => {
    const user = userEvent.setup();
    const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(contractsDocOf(store));

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}{Backspace}');
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getAllByTestId('contract-row')).toHaveLength(3);
  });

  it('after deleting "#0" focus moves to the neighbouring row (restoring by key finds one)', async () => {
    const user = userEvent.setup();
    const store = hashStore([null, http('#0', { title: 'Hash' }), http('c1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[1]!);
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[1]!)),
    );
  });

  it('"Move up"/"Move down" on rows with the id "#N" work within the rows that have an id', async () => {
    const user = userEvent.setup();
    const store = hashStore([http('#0', { title: 'Zero' }), http('#1', { title: 'One' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Move down' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['#1', '#0']);
    await user.click(
      within(screen.getAllByTestId('contract-row')[1]!).getByRole('button', { name: 'Move up' }),
    );
    expect(list(store).map((contract) => contract['id'])).toEqual(['#0', '#1']);
  });

  it('the detail of row "#0" after a null row opens that very row', async () => {
    const user = userEvent.setup();

    mount(hashStore([null, http('#0', { title: 'Hash' })]), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    expect((await screen.findByTestId('contract-detail')).textContent).toContain('Hash');
  });
});

describe('two contracts of an edge with one id are different rows (key, detail, arrows, return)', () => {
  const dupStore = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('x', { title: 'First' }), http('x', { title: 'Second' })] as Contract[] },
    );
  const keysOnScreen = () =>
    [...document.querySelectorAll<HTMLElement>('[data-row-key]')].map(
      (element) => element.dataset['rowKey'],
    );

  it('the data-row-key of the two rows differs, the first is "e1/x"', async () => {
    mount(dupStore(), edgeSelection);
    await screen.findAllByTestId('contract-row');
    const keys = keysOnScreen();

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys[0]).toBe('e1/x');
  });

  it('the detail of the second row shows the second contract, of the first the first', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    const second = (await screen.findByTestId('contract-detail')).textContent ?? '';

    expect(second).toContain('Second');
    expect(second).not.toContain('First');
    await user.keyboard('{Escape}');
    await user.click(rowButton((await screen.findAllByTestId('contract-row'))[0]!));
    const first = (await screen.findByTestId('contract-detail')).textContent ?? '';

    expect(first).toContain('First');
    expect(first).not.toContain('Second');
  });

  it('the Down/Up arrows pass through both rows one by one', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[0]!);
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(rowButton(rows[1]!));
    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(rowButton(rows[0]!));
  });

  it('returning from the detail of the second row focuses it', async () => {
    const user = userEvent.setup();

    mount(dupStore(), edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(rowButton(rows[1]!));
    await screen.findByTestId('contract-detail');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[1]!)),
    );
  });
});

describe('a repeat-id row does not address the first record with the same id', () => {
  const editorWith = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  const titles = (store: EditorStore) => list(store).map((contract) => contract['title']);

  for (const key of ['{Delete}', '{Backspace}']) {
    it(`${key} on a repeat row: the file does not change, the first record stays`, async () => {
      const user = userEvent.setup();
      const store = editorWith([http('x', { title: 'First' }), http('x', { title: 'Second' })]);

      mount(store, edgeSelection);
      const rows = await screen.findAllByTestId('contract-row');
      const before = JSON.stringify(contractsDocOf(store));

      await focusRow(rows[1]!);
      await user.keyboard(key);
      expect(JSON.stringify(contractsDocOf(store))).toBe(before);
      expect(titles(store)).toEqual(['First', 'Second']);
      expect(store.getState().canUndo).toBe(false);
    });
  }

  it('control: Delete on the first x removes it, Undo brings it back', async () => {
    const user = userEvent.setup();
    const store = editorWith([http('x', { title: 'First' }), http('x', { title: 'Second' })]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(contractsDocOf(store));

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}');
    expect(titles(store)).toEqual(['Second']);
    act(() => store.getState().undo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
  });

  it('"Move up" of y past a repeat neighbour x: y takes the place of the repeat, Undo is byte for byte', async () => {
    const user = userEvent.setup();
    const store = editorWith([
      http('x', { title: 'X1' }),
      http('x', { title: 'X2' }),
      http('y', { title: 'Y' }),
    ]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(contractsDocOf(store));

    await user.click(within(rows[2]!).getByRole('button', { name: 'Move up' }));
    expect(titles(store)).toEqual(['X1', 'Y', 'X2']);
    act(() => store.getState().undo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
  });

  it('"Move down" of y past a repeat neighbour x: y takes the place of the repeat, Undo is byte for byte', async () => {
    const user = userEvent.setup();
    const store = editorWith([
      http('x', { title: 'X1' }),
      http('y', { title: 'Y' }),
      http('x', { title: 'X2' }),
    ]);

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');
    const before = JSON.stringify(contractsDocOf(store));

    await user.click(within(rows[1]!).getByRole('button', { name: 'Move down' }));
    expect(titles(store)).toEqual(['X1', 'X2', 'Y']);
    act(() => store.getState().undo());
    expect(JSON.stringify(contractsDocOf(store))).toBe(before);
  });
});
