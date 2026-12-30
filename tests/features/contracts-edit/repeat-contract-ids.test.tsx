// Contract ids that repeat: deletion, the closed row, reading, a visible refusal and re-rendering.
import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import {
  focusRow,
  http,
  mount,
  rowButton,
  contractsDocOf,
} from '@/features/contracts/test-support';
import {
  on,
  partsOf,
  marks,
  parts,
  webStore,
  formStore,
  queueStore,
  message,
  open,
  lines,
  button,
  undo,
  failed,
  installScreen,
} from './repeat-screen';

installScreen();

describe('duplicate contract id', () => {
  const behavior = () => screen.getByLabelText<HTMLTextAreaElement>('Behavior');
  const name = () => screen.getByLabelText<HTMLInputElement>('Message name');
  const contents = (store: EditorStore, key = 'description') =>
    ['e1', 'e2'].map((edgeId) => on(store, edgeId).map((contract) => contract[key]));
  const retype = async (
    user: ReturnType<typeof userEvent.setup>,
    element: HTMLElement,
    text: string,
  ) => {
    await user.clear(element);
    await user.type(element, text);
    await user.tab();
  };

  it.each<[string, Record<string, unknown[]>, { edgeId: string; expected: string[][] }]>([
    [
      'the first one on e2',
      {
        e1: [message('m2', 'Order', { content: 'B' })],
        e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      },
      { edgeId: 'e2', expected: [['B'], ['new', 'B']] },
    ],
    [
      'a record on e2',
      {
        e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
        e2: [message('m2', 'Order', { content: 'B' })],
      },
      { edgeId: 'e2', expected: [['A', 'new'], ['new']] },
    ],
    [
      'the first one on e1, HTTP form',
      {
        e1: [http('m1', { description: 'B' }), message('m1', 'Order', { content: 'B' })],
        e2: [message('m2', 'Order', { content: 'B' })],
      },
      { edgeId: 'e1', expected: [['new', 'B'], ['B']] },
    ],
  ])('row %s', async (_name, edges, { edgeId, expected }) => {
    const store = queueStore(edges);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId });
    // Only the first record of a connection is not a duplicate; where its row stands depends on the role
    const firsts = (await screen.findAllByTestId('contract-row')).filter(
      (element) => !element.textContent.includes('duplicate id'),
    );

    expect(firsts).toHaveLength(1);
    await user.click(rowButton(firsts[0]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await retype(user, behavior(), 'new');
    expect(contents(store)).toEqual(expected);
  });

  it('clearing the description from e2: the key is removed from the duplicate, the first e1 record is kept', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      e2: [message('m2', 'Order', { content: 'B' })],
    });
    const before = structuredClone(contractsDocOf(store));
    const cleared = (id: string) => {
      const raw = message(id, 'Order', { content: '' });

      delete raw['description'];

      return raw;
    };

    const after = {
      e1: [message('m1', 'Paid', { content: 'A' }), cleared('m1')],
      e2: [cleared('m2')],
    };
    const user = await open(store, { edgeId: 'e2' });

    await user.clear(behavior());
    await user.tab();
    expect(contractsDocOf(store).edges).toEqual(after);
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);

    act(() => {
      store.getState().redo();
    });

    expect(contractsDocOf(store).edges).toEqual(after);
  });

  const conflict = () => screen.queryAllByText(/but a different description/).length;
  const secondTwin = {
    e1: [message('m2', 'Order', { content: 'B' })],
    e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
  };

  it('row 1: no shared message, there is a warning', async () => {
    await open(queueStore(secondTwin), { edgeId: 'e2' });
    expect(screen.queryByText(/used on/)).toBeNull();
    expect(conflict()).toBeGreaterThan(0);
  });

  it('row 2: no rename question, the name changes only in this record', async () => {
    const store = queueStore(secondTwin);
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.queryByText(/Rename the message/)).toBeNull();
    expect(contents(store, 'name')).toEqual([['Order'], ['Zed', 'Order']]);
  });

  it('row 3: no warning about a different description', async () => {
    const e2 = [message('m1', 'Zed', { content: 'A' }), message('m1', 'Order', { content: 'B' })];

    await open(queueStore({ e1: [message('m2', 'Order', { content: 'C' })], e2 }), {
      edgeId: 'e2',
    });
    expect(name().value).toBe('Zed');
    expect(conflict()).toBe(0);
  });

  it('row 4: the merge is announced, there is "Undo"', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', { content: 'B' }), message('m3', 'Created', { content: 'A' })],
      e2: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
    });
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Created');
    expect(screen.getByText(/matched the message on 1 connection /)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(contents(store, 'name')).toEqual([
      ['Order', 'Created'],
      ['Paid', 'Order'],
    ]);
  });

  it('row 5, control: the question about two edges', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', { content: 'A' })],
      e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Paid', { content: 'B' })],
    });
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(contents(store, 'name')).toEqual([['Order'], ['Order', 'Paid']]);
  });

  it('row 3: the name from e2 changes in the record, its duplicate and the copy', async () => {
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'A' })],
      e2: [message('m2', 'Order', { content: 'A' })],
    });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(contents(store, 'name')).toEqual([['Zed', 'Zed'], ['Zed']]);
    expect(contents(store, 'id')).toEqual([['m1', 'm1'], ['m2']]);
    // Two connections, not three records: the repeated id sits on the same connection
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    expect(conflict()).toBe(0);
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
  });
});

function expectMarkedRepeat(rows: HTMLElement[]) {
  expect(within(rows[1]!).getByText('duplicate id')).toBeTruthy();
  expect(within(rows[0]!).queryByText('duplicate id')).toBeNull();
  expect(within(rows[1]!).queryByRole('button', { name: /Delete|Duplicate|Move/ })).toBeNull();
  // Control: the first row does have the actions
  expect(within(rows[0]!).getAllByRole('button', { name: /Delete/ }).length).toBe(1);
}

describe('a duplicate contract row is closed', () => {
  it('the mark is there, no actions, keys change nothing; deleting the first one removes the first', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      e2: [message('m2', 'Order', { content: 'B' })],
    });

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'm2',
        path: ['description'],
        value: 'new',
      });
    });

    expect(on(store).map((contract) => contract['description'])).toEqual(['A', 'new']);
    const doc = contractsDocOf(store);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId: 'e1' });
    const rows = await screen.findAllByTestId('contract-row');

    expectMarkedRepeat(rows);
    // The screen sets its first focus late: without waiting it would move the keys to the first row
    await focusRow(rows[1]!);
    expect(document.activeElement).toBe(rowButton(rows[1]!));
    await user.keyboard('{Delete}{Backspace}');
    expect(contractsDocOf(store)).toBe(doc);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByTestId('contract-editor')).toBeNull();
    await user.keyboard('{Delete}{Backspace}{Enter}');
    expect(contractsDocOf(store)).toBe(doc);
    const back = screen.queryByRole('button', { name: 'Back to list' });

    if (back !== null) {
      await user.click(back);
    }

    const again = await screen.findAllByTestId('contract-row');

    await user.click(within(again[0]!).getByRole('button', { name: /Delete/ }));
    expect(on(store).map((contract) => contract['name'])).toEqual(['Order']);
  });
});

describe('reading shows each part once', () => {
  const reading = () => document.querySelector<HTMLElement>('[data-testid="contract-detail"]')!;
  const cells = () =>
    Array.from(reading().querySelectorAll('tbody tr')).map((element) => element.textContent ?? '');
  const step = (store: EditorStore, name: 'undo' | 'redo') =>
    act(() => {
      store.getState()[name]();
    });
  const at = { edgeId: 'e1', contractId: 'c1' };

  it('undo and redo of a field deletion', async () => {
    const store = webStore({ query: parts('p:A p:B p:C q:D') });

    store.getState().dispatch({ type: 'removeContractPart', ...at, path: ['query'], partId: 1 });
    await open(store, { editing: false });
    const names = () => cells().map((cell) => /n[A-Z]/.exec(cell)![0]);

    expect(names()).toEqual(['nA', 'nC', 'nD']);
    step(store, 'undo');
    expect(names()).toEqual(['nA', 'nB', 'nC', 'nD']);
    step(store, 'redo');
    expect(names()).toEqual(['nA', 'nC', 'nD']);
  });

  it('going to the next contract and back', async () => {
    const store = webStore({ query: parts('p:A p:B q:D') }, [
      http('c2', { query: parts('p:E p:F') }),
    ]);
    const user = await open(store, { editing: false });
    const names = () => cells().map((cell) => /n[A-Z]/.exec(cell)![0]);

    expect(names()).toEqual(['nA', 'nB', 'nD']);
    await user.click(screen.getByRole('button', { name: 'Next contract' }));
    expect(names()).toEqual(['nE', 'nF']);
    await user.click(screen.getByRole('button', { name: 'Previous contract' }));
    expect(names()).toEqual(['nA', 'nB', 'nD']);
  });

  it('Data errors: undo of a move', async () => {
    const store = formStore('data', {
      form: 'data',
      operation: 'read',
      object: 'o',
      errors: ['A', 'B', 'C'].map((mark) => ({ id: 'p', code: `c${mark}`, mark })),
    });

    store
      .getState()
      .dispatch({ type: 'moveContractPart', ...at, path: ['errors'], partId: 2, to: 1 });
    await open(store, { editing: false });
    expect(cells()).toEqual(['cA', 'cC', 'cB']);
    step(store, 'undo');
    expect(cells()).toEqual(['cA', 'cB', 'cC']);
  });

  it('responses: undo of deleting 204, the order is as for a file with different ids', async () => {
    const responses = (ids: string[]) =>
      [200, 500, 204].map((status, i) => ({ id: ids[i]!, status, description: `d${status}` }));
    const shown = () => reading().textContent!.match(/d\d{3}/g);

    await open(webStore({ responses: responses(['a', 'b', 'c']) }), { editing: false });
    const expected = shown();

    expect([...expected!].sort()).toEqual(['d200', 'd204', 'd500']);
    cleanup();
    const store = webStore({ responses: responses(['p', 'p', 'p']) });

    store
      .getState()
      .dispatch({ type: 'removeContractPart', ...at, path: ['responses'], partId: 2 });
    await open(store, { editing: false });
    expect([...shown()!].sort()).toEqual(['d200', 'd500']);
    step(store, 'undo');
    expect(shown()).toEqual(expected);
  });
});

describe('a refusal is visible on screen', () => {
  it('row removed behind the screen: command rejected, document unchanged, editFailed shown', async () => {
    const store = webStore({ query: parts('p:A p:B') });

    await open(store);
    const stale = lines('Query parameters')[1]!;
    const trash = button(stale, /^Delete/);

    // Both commands in one tick, so the screen has not seen the removal yet
    act(() => {
      store.getState().dispatch({
        type: 'removeContractPart',
        edgeId: 'e1',
        contractId: 'c1',
        path: ['query'],
        partId: 1,
      });
      const doc = contractsDocOf(store);

      trash.click();
      expect(contractsDocOf(store)).toBe(doc);
    });

    expect(failed()).not.toBeNull();
    expect(marks(partsOf(on(store)[0], 'query'))).toBe('A');
  });
});
