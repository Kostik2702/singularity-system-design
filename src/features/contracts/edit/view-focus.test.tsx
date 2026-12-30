import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { withinStatus } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import { ContractsScreen } from '@/features/contracts/contracts-screen';
import {
  createEdge,
  focusRow,
  frame,
  http,
  mount,
  newStore,
  rowButton,
} from '@/features/contracts/test-support';
import { edgeSelection, list, field, openDetail } from './testing/contract-list';

afterEach(cleanup);

describe('focus in a filtered list does not move from the field to a row that appeared', () => {
  const webStore = (records: unknown[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: records as Contract[] },
    );
  /** Contracts with titles; the id is the title itself. */
  const titled = (...titles: string[]) => webStore(titles.map((title) => http(title, { title })));
  const ids = (store: EditorStore) => list(store).map((contract) => contract['id']);
  const rowOf = (title: string) =>
    screen
      .getAllByTestId('contract-row')
      .find((element) => rowButton(element).getAttribute('aria-label')!.startsWith(`${title},`))!;
  const filterField = () => screen.getByLabelText<HTMLInputElement>('Filter');

  async function filtered(store: EditorStore, text: string) {
    const user = userEvent.setup();

    mount(store, edgeSelection);
    await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
    await user.type(filterField(), text);

    return user;
  }

  describe('deletion', () => {
    it.each([
      ['Login', '{Delete}', 'Logout'],
      ['Logout', 'the button', 'Logs'],
      ['Logs', '{Backspace}', 'Logout'],
    ])('"%s" deleted (%s): focus is on the visible row "%s"', async (removed, how, focused) => {
      const store = titled('Login', 'Refund', 'Logout', 'Orders', 'Logs');
      const user = await filtered(store, 'log');

      if (how === 'the button') {
        await user.click(within(rowOf(removed)).getByRole('button', { name: 'Delete contract' }));
      } else {
        rowButton(rowOf(removed)).focus();
        await user.keyboard(how);
      }

      expect(ids(store)).toEqual(
        ['Login', 'Refund', 'Logout', 'Orders', 'Logs'].filter((id) => id !== removed),
      );
      expect(document.activeElement).toBe(rowButton(rowOf(focused)));
    });

    it('no visible ones left: focus goes to the filter field and stays while the filter is cleared', async () => {
      const store = titled('Login', 'Logout', 'Users');
      const user = await filtered(store, 'logi');

      rowButton(rowOf('Login')).focus();
      await user.keyboard('{Backspace}');
      expect(screen.getByText('Nothing found')).toBeTruthy();
      const field = filterField();

      expect(document.activeElement).toBe(field);

      for (let i = 0; i < 6; i++) {
        await user.keyboard('{Backspace}');
        expect(document.activeElement).toBe(field);
      }

      expect(field.value).toBe('');
      expect(ids(store)).toEqual(['Logout', 'Users']);
    });

    it('the last contract of an edge deleted under a non-empty filter: focus is on "Add contract"', async () => {
      const store = titled('Login', 'Logout');
      const user = await filtered(store, 'log');

      rowButton(rowOf('Login')).focus();
      await user.keyboard('{Delete}');
      await user.keyboard('{Delete}');
      expect(ids(store)).toEqual([]);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add contract' }));
    });

    it.each([
      ['a record without an id', [http('c1'), { form: 'http' }]],
      ['two records without an id', [http('c1'), { form: 'http' }, { form: 'http' }]],
      ['a repeat id', [http('x', { title: 'First' }), http('x', { title: 'Second' })]],
    ])(
      'followed by %s: focus is on the row that took the place of the deleted one',
      async (_name, records) => {
        const user = userEvent.setup();
        const store = webStore(records);

        mount(store, edgeSelection);
        await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
        await user.keyboard('{Delete}');
        expect(list(store)).toHaveLength(records.length - 1);
        expect(document.activeElement).toBe(rowButton(screen.getAllByTestId('contract-row')[0]!));
      },
    );
  });

  it('with no filter field the filter does not apply; "Undo" brings the field back with its former text', async () => {
    const store = titled('Login', 'Users');
    const user = await filtered(store, 'logi');

    rowButton(rowOf('Login')).focus();
    await user.keyboard('{Delete}');
    expect(screen.queryByLabelText('Filter')).toBeNull();
    expect(screen.queryByText('Nothing found')).toBeNull();
    expect(document.activeElement).toBe(rowButton(rowOf('Users')));
    await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
    expect(filterField().value).toBe('logi');
    expect(screen.getAllByTestId('contract-row')).toHaveLength(1);
    expect(rowOf('Login')).toBeTruthy();
  });

  describe('returning from the detail', () => {
    type User = ReturnType<typeof userEvent.setup>;
    const press = (user: User, name: string) => user.click(screen.getByRole('button', { name }));
    const rename = async (user: User, title: string) => {
      await press(user, 'Edit');
      await user.clear(screen.getByLabelText('Title'));
      await user.type(screen.getByLabelText('Title'), title);
      await press(user, 'Done');
    };

    it.each([
      ['renamed', (user: User) => rename(user, 'Log')],
      ['a hidden neighbour opened', (user: User) => press(user, 'Next contract')],
    ])(
      '%s, the row is hidden: focus goes to the filter field and stays there',
      async (_name, leave) => {
        const store = titled('Login', 'Logout', 'Users');
        const user = await filtered(store, 'login');

        await user.click(rowButton(rowOf('Login')));
        await leave(user);
        await press(user, 'Back to list');
        const field = filterField();

        expect(document.activeElement).toBe(field);

        for (let i = 0; i < 7; i++) {
          await user.keyboard('{Backspace}');
          expect(document.activeElement).toBe(field);
        }

        expect(field.value).toBe('');
        expect(ids(store)).toEqual(['Login', 'Logout', 'Users']);
      },
    );

    it('the row is visible: focus is on it', async () => {
      const store = titled('Login', 'Logout', 'Users');
      const user = await filtered(store, 'log');

      await user.click(rowButton(rowOf('Logout')));
      await rename(user, 'Logoff');
      await press(user, 'Back to list');
      expect(document.activeElement).toBe(rowButton(rowOf('Logoff')));
    });
  });

  describe('key repeat', () => {
    it.each(['Delete', 'Backspace'])(
      'holding %s deletes one contract, a new press the next one',
      async (key) => {
        const user = userEvent.setup();
        const store = titled('A', 'B', 'C', 'D');

        mount(store, edgeSelection);
        await focusRow((await screen.findAllByTestId('contract-row'))[1]!);
        await user.keyboard(`{${key}>6/}`);
        expect(ids(store)).toEqual(['A', 'C', 'D']);
        expect(document.activeElement).toBe(rowButton(rowOf('C')));
        await user.keyboard(`{${key}}`);
        expect(ids(store)).toEqual(['A', 'D']);
      },
    );

    it('holding an arrow walks the rows', async () => {
      const user = userEvent.setup();
      const store = titled('A', 'B', 'C', 'D');

      mount(store, edgeSelection);
      await focusRow((await screen.findAllByTestId('contract-row'))[0]!);
      await user.keyboard('{ArrowDown>3/}');
      expect(document.activeElement).toBe(rowButton(rowOf('D')));
      expect(ids(store)).toEqual(['A', 'B', 'C', 'D']);
    });
  });
});

describe('focus of the contracts view, "Undo" in the announcement, the entry announcement', () => {
  const three = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { title: 'Login' }),
          http('c2', { title: 'Users' }),
          http('c3', { title: 'Logout' }),
        ],
      },
    );
  const titles = (store: EditorStore) => list(store).map((contract) => contract['title']);
  const focusedRow = () => document.activeElement?.closest('[data-contract-id]');
  const undoInStatus = () => withinStatus().queryByRole('button', { name: 'Undo' });
  const press = (name: string) => screen.getByRole('button', { name });

  it('the next history step removes "Undo" at once, and a redo does not revive it', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(undoInStatus()).not.toBeNull();

    act(() => {
      store.getState().undo();
      store.getState().redo();
    });

    expect(undoInStatus()).toBeNull();
    expect(titles(store)).toEqual(['Users', 'Logout']);
  });

  it('a press that came a sheet step late undoes nothing', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    const button = undoInStatus()!;

    act(() => {
      store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'A2' } });
      button.click();
    });

    expect(store.getState().schema.nodes[0]!.name).toBe('A2');
    expect(titles(store)).toEqual(['Users', 'Logout']);
    expect(undoInStatus()).toBeNull();
  });

  it('deletion from the detail: focus is on the row that took the place of the deleted one', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await openDetail(user, 1, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c3');
  });

  it('deleting from the detail the last visible one under a filter: focus goes to the previous visible one', async () => {
    const user = userEvent.setup();
    const store = three();

    mount(store, edgeSelection);
    await screen.findAllByTestId('contract-row');
    await user.type(screen.getByRole('searchbox'), 'log');
    await openDetail(user, 1, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c1');
  });

  it('a repeat id: deletion from the detail leads to the list, the next undo is announced', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('x', { title: 'One' }), http('x', { title: 'Two' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    await user.click(press('Delete contract'));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(document.activeElement).toBe(rowButton(screen.getByTestId('contract-row')));
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['Two']);
    await user.click(press('Back to list'));
    await user.click(press('Add contract'));
    act(() => store.getState().undo());
    expect(screen.getByRole('status').textContent).toBe('Contract deleted');
    expect(focusedRow()).toBeTruthy();
  });

  it('"Edit" focuses "Path", "Done" focuses the title', async () => {
    const user = userEvent.setup();

    mount(three(), edgeSelection);
    await openDetail(user, 0);
    expect(document.activeElement).toBe(screen.getByLabelText('Path'));
    await user.click(press('Done'));
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2 }));
  });

  it('"Undo" in the announcement: focus is on the restored row, the undo is named once', async () => {
    const user = userEvent.setup();
    const store = three();
    const onStep = vi.fn();

    render(
      <ContractsScreen
        store={store}
        selection={edgeSelection}
        renderFrame={frame}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onSelectionChange={vi.fn()}
        onStep={onStep}
      />,
    );
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[1]!).getByRole('button', { name: 'Delete contract' }));
    undoInStatus()!.focus();
    await user.keyboard('{Enter}');
    expect(titles(store)).toEqual(['Login', 'Users', 'Logout']);
    expect(focusedRow()?.getAttribute('data-contract-id')).toBe('c2');
    expect(onStep.mock.calls).toEqual([['undo', ['e1']]]);
  });

  it('an action before the entry announcement: the entry is silent, "Undo" stays', async () => {
    const store = three();
    // A click from a layout effect lands in the same commit, before the entry effect, however fast the machine is.
    let isClicked = false;

    function ClickOnFirstShow() {
      useLayoutEffect(() => {
        const button = document.querySelector<HTMLElement>('[aria-label="Delete contract"]');

        if (isClicked || button === null) {
          return;
        }

        isClicked = true;
        button.click();
      });

      return null;
    }

    render(
      <ContractsScreen
        store={store}
        selection={edgeSelection}
        renderFrame={(parts) => (
          <>
            {frame(parts)}
            <ClickOnFirstShow />
          </>
        )}
        onExit={vi.fn()}
        onRetry={vi.fn()}
        onStartOver={vi.fn()}
        onSelectionChange={vi.fn()}
      />,
    );
    await waitFor(() => expect(titles(store)).toEqual(['Users', 'Logout']));
    expect(screen.getByRole('status').textContent).toBe('Contract deletedUndo');
  });

  const withBody = (names: string[]) =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { body: names.map((name) => field(name, `p_${name}`)) })] },
    );
  const fieldName = () => (document.activeElement as HTMLInputElement).value;

  it('after "Delete" at a field the next name is focused, without one "Add" of this block', async () => {
    const user = userEvent.setup();

    mount(withBody(['x', 'y']), edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Delete field x' }));
    expect(fieldName()).toBe('y');
    await user.click(screen.getByRole('button', { name: 'Delete field y' }));
    expect(document.activeElement).toBe(press('Add field: Request body'));
  });

  it('a held Enter on "Delete" of the last field adds no new one', async () => {
    const user = userEvent.setup();
    const store = withBody(['x']);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Delete field x' }));
    expect(fireEvent.keyDown(document.activeElement!, { key: 'Enter', repeat: true })).toBe(false);
  });

  it('"Move up" at the first place stays focused and does nothing', async () => {
    const user = userEvent.setup();
    const store = withBody(['x', 'y']);

    mount(store, edgeSelection);
    await openDetail(user);
    const up = () =>
      within(screen.getAllByRole('row')[1]!).getByRole('button', { name: 'Move up' });

    await user.click(
      within(screen.getAllByRole('row')[2]!).getByRole('button', { name: 'Move up' }),
    );
    expect(document.activeElement).toBe(up());
    expect((up() as HTMLButtonElement).disabled).toBe(false);
    const revision = store.getState().contractsRevision;

    await user.click(up());
    expect(store.getState().contractsRevision).toBe(revision);
    expect(document.activeElement).toBe(up());
  });
});
