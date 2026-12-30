import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { withinStatus } from '@/features/app-context/test-support';
import { mount, contractsDocOf, newQueueStore } from '@/features/contracts/test-support';
import { edgeSelection, list, field, message, openDetail } from './testing/contract-list';

afterEach(cleanup);

describe('queue messages', () => {
  const same = { title: 'Created', payload: [field('orderId', 'p1')] };
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;

  it('the name is written on leaving the field by one command; Enter acts like Tab, the editor stays', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', same)], []);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    await user.keyboard('{Enter}');
    expect(list(store)[0]!['name']).toBe('OrderCreatedX');
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
    await user.type(nameField(), 'Y');
    await user.tab();
    expect(list(store)[0]!['name']).toBe('OrderCreatedXY');
    // Two commits in a row inside the merge window are two steps of history: confirmations do not merge
    act(() => store.getState().undo());
    expect(list(store)[0]!['name']).toBe('OrderCreatedX');
    act(() => store.getState().undo());
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('a group of two copies: the "Rename the message on 2 connections?" question, Enter renames both in one step', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getAllByText('Changes on all 2 connections')).toHaveLength(2);
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    await user.type(nameField(), 'X');
    await user.tab();
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename' }));
    await user.keyboard('{Enter}');
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatedX');
    act(() => store.getState().undo());
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('Esc on the question is "Revert": the former value is selected, focus is in the field', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.tab();
    await user.keyboard('{Escape}');
    expect(screen.queryByText(/Rename the message on/)).toBeNull();
    expect(list(store)[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(nameField());
    expect(nameField().value).toBe('OrderCreated');
    expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, 12]);
  });

  it('leaving while the question is open means "Revert", the transition happens', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.keyboard('{Enter}');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('a check before the transition: the typed name is written on the "Back to list" click', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', same)], []);

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'Z');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(list(store)[0]!['name']).toBe('OrderCreatedZ');
  });

  it('an empty message joins, the description is filled in, an announcement', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', '', { channel: 'orders' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('orderId', 'p1')]);
    expect(withinStatus().getByText('Queue message found, description filled in')).toBeTruthy();
    expect(screen.getAllByText('Queue message found, description filled in')).toHaveLength(2);
  });

  it('an own description: a warning, nothing is overwritten, at both fields', async () => {
    const user = userEvent.setup();
    const own = { payload: [field('id', 'p9')] };
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderPlaced', own)],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('id', 'p9')]);
    expect(screen.getAllByText(/already has a message with this channel and name/)).toHaveLength(2);
  });

  it('a matched message merges at once; an announcement with N other edges and "Undo"', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreatd', same)],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();
    expect(
      withinStatus().getByText(/The message matched the message on 1 connection and is now shared/),
    ).toBeTruthy();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatd');
  });

  it('the "publishes / reads" role changes only the direction of this edge', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', same)],
      [message('m2', 'OrderCreated', same)],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('radio', { name: 'reads' }));
    expect(list(store, 'e1')[0]!['direction']).toBe('backward');
    expect(list(store, 'e2')[0]!['direction']).toBe('forward');
  });

  it('"Add message": picking an existing one without participant names, and a new one', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'StockReserved', { channel: 'stock', ...same })],
      [],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await user.click(await screen.findByRole('button', { name: 'Add message' }));
    const dialog = await screen.findByRole('dialog');

    expect(within(dialog).getByText('StockReserved')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/Order Service|Billing/);
    await user.click(within(dialog).getByRole('radio', { name: /StockReserved/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(list(store, 'e2')).toHaveLength(1);
    expect(list(store, 'e2')[0]).toMatchObject({ name: 'StockReserved', direction: 'forward' });
    expect(list(store, 'e2')[0]!['payload']).toEqual([field('orderId', 'p1')]);
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
  });

  it('"Add message" → "New message": empty, focus in "Message name"', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await user.click(await screen.findByRole('button', { name: 'Add message' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add' }),
    );
    expect(list(store)[0]).toMatchObject({ form: 'async', name: '', direction: 'forward' });
    await waitFor(() => expect(document.activeElement).toBe(nameField()));
  });
});

describe('a repeated message on an edge', () => {
  it('two messages with the same name, channel and direction give a warning', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'A'), message('m2', 'A')], []);

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getByText('Message repeats')).toBeTruthy();
  });
});

describe('joining and merging queue messages', () => {
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  // The notice above the fields; in the app the status line is replaced by the announcement of the sheet undo
  const notice = () =>
    within(screen.getByTestId('contract-detail')).queryByText(
      'Queue message found, description filled in',
    );
  const merged = () =>
    withinStatus().queryByText(/The message matched the message on 1 connection/);
  const content = { description: 'Order created', payload: [field('orderId', 'p1')] };

  async function join() {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', content)],
      [message('m2', 'New', {})],
    );

    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    const before = contractsDocOf(store);

    await user.clear(nameField());
    await user.type(nameField(), 'OrderCreated');
    await user.tab();

    return { user, store, before };
  }

  it('a rename and filling in the description are one step: one undo brings all back, no notice', async () => {
    const { store, before } = await join();
    const after = contractsDocOf(store);

    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(nameField().value).toBe('New');
    expect(notice()).toBeNull();
    act(() => store.getState().redo());
    expect(contractsDocOf(store)).toEqual(after);
  });

  it('the notice outlives the next edit and its undo, goes out with the undo of the join', async () => {
    const { store } = await join();

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'm2',
        path: ['description'],
        value: 'other',
      });
    });

    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(notice()).not.toBeNull();
    act(() => store.getState().undo());
    expect(notice()).toBeNull();
  });

  const parts = (...names: string[]) => ({ payload: names.map((name, i) => field(name, `p${i}`)) });
  const two = async (e1: string[], e2: string[]) => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', parts(...e1))],
      [message('m2', 'OrderCreated', parts(...e2))],
    );

    mount(store, edgeSelection);
    await openDetail(user);

    return { user, store, before: contractsDocOf(store) };
  };

  const press = (user: ReturnType<typeof userEvent.setup>, name: RegExp, at = 0) =>
    user.click(screen.getAllByRole('button', { name })[at]!);

  const EQUALIZE = [
    ['removing', ['orderId', 'note'], ['orderId'], /^Delete field/, 1],
    ['reordering', ['note', 'orderId'], ['orderId', 'note'], /^Move up/, 1],
    ['adding', ['orderId'], ['orderId', ''], /^Add field/, 1],
  ] as const;

  for (const [what, e1, e2, button, at] of EQUALIZE) {
    it(`${what} a field that made the contents equal is announced with "Undo"`, async () => {
      const { user, store, before } = await two([...e1], [...e2]);

      await press(user, button, at);
      expect(merged()).not.toBeNull();
      await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
      expect(contractsDocOf(store)).toEqual(before);
    });
  }

  it('removing a field that merged nothing adds no announcements', async () => {
    const { user } = await two(['orderId', 'note'], ['orderId', 'note']);

    await press(user, /^Delete field/, 1);
    expect(merged()).toBeNull();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
  });

  it('text and removal by one click: the merge of the first step is not attributed to the removal', async () => {
    const { user, store } = await two(['orderIdX', 'note'], ['orderId', 'note']);
    const cell = screen.getByDisplayValue('orderIdX') as HTMLInputElement;

    await user.clear(cell);
    await user.type(cell, 'orderId');
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(list(store, 'e1')[0]!['payload']).toEqual([field('orderId', 'p0')]);
    expect(merged()).toBeNull();
  });
});

describe('the "Rename?" question and the field focus', () => {
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  const question = () => screen.queryByText('Rename the message on 2 connections?');
  const ctrlS = () => fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true });
  const names = (store: EditorStore) => [list(store, 'e1')[0]!.name, list(store, 'e2')[0]!.name];
  const caret = () => [nameField().selectionStart, nameField().selectionEnd];

  async function typed() {
    const user = userEvent.setup();
    const store = newQueueStore(
      [message('m1', 'OrderCreated', { title: 'Created' })],
      [message('m2', 'OrderCreated', { title: 'Created' })],
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');

    return { user, store };
  }

  it('after "Rename" focus is in the same field, the cursor at the end', async () => {
    const { user } = await typed();

    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(document.activeElement).toBe(nameField());
    expect(caret()).toEqual([13, 13]);
  });

  it('Enter in the field with the question open renames, a key repeat does not', async () => {
    const { user, store } = await typed();

    ctrlS();
    fireEvent.keyDown(nameField(), { key: 'Enter', repeat: true });
    expect(question()).toBeTruthy();
    expect(names(store)).toEqual(['OrderCreated', 'OrderCreated']);
    await user.keyboard('{Enter}');
    expect(question()).toBeNull();
    expect(names(store)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    expect(document.activeElement).toBe(nameField());
  });

  it('Enter in a field with the former value only closes the question, no steps', async () => {
    const { user, store } = await typed();

    ctrlS();
    await user.keyboard('{Backspace}{Enter}');
    expect(question()).toBeNull();
    expect(store.getState().canUndo).toBe(false);
  });

  it('the value changed not from the field: the question closes', async () => {
    const { user, store } = await typed();

    await user.tab();
    await user.keyboard('{Enter}');
    await user.type(nameField(), 'Y');
    ctrlS();
    act(() => nameField().blur());
    expect(question()).toBeTruthy();
    act(() => store.getState().undo());
    expect(question()).toBeNull();
    expect(nameField().value).toBe('OrderCreated');
  });

  const editing = () => screen.getByTestId('contract-detail').dataset['editing'];
  const button = (name: 'Rename' | 'Revert') => screen.getByRole('button', { name });

  describe.each(['Rename', 'Revert'] as const)('focus on the "%s" button', (on) => {
    it.each([
      ['undoing the step', 'OrderCreated', (store: EditorStore) => store.getState().undo()],
      [
        'an edit of another copy',
        'Elsewhere',
        (store: EditorStore) => {
          store.getState().dispatch({
            type: 'joinQueueMessage',
            edgeId: 'e2',
            contractId: 'm2',
            path: ['name'],
            value: 'Elsewhere',
          });
        },
      ],
    ])(
      '%s removes the question: focus is in the field, Esc keeps edit mode',
      async (_, value, change) => {
        const { user, store } = await typed();

        await user.keyboard('{Enter}{Enter}');
        await user.type(nameField(), 'Y{Enter}');
        act(() => button(on).focus());
        act(() => change(store));
        expect(question()).toBeNull();
        expect(document.activeElement).toBe(nameField());
        expect(nameField().value).toBe(value);
        expect(caret()).toEqual([value.length, value.length]);
        await user.keyboard('{Escape}');
        expect(editing()).toBe('true');
      },
    );
  });

  it('a click away while a question button is focused does not return focus to the field', async () => {
    const { user } = await typed();

    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(button('Rename'));
    // `pointerdown` only: the focus move made by the click itself must not hide the return to the field
    fireEvent.pointerDown(document.body);
    expect(question()).toBeNull();
    expect(document.activeElement).not.toBe(nameField());
  });

  describe.each([{ isComposing: true }, { keyCode: 229 }])('an IME input key %o', (ime) => {
    const enter = () => fireEvent.keyDown(nameField(), { key: 'Enter', ...ime });
    const escape = () => fireEvent.keyDown(nameField(), { key: 'Escape', ...ime });

    it('on two edges it does not open, confirm or close the question', async () => {
      const { user, store } = await typed();

      enter();
      expect(question()).toBeNull();
      escape();
      expect(nameField().value).toBe('OrderCreatedX');
      ctrlS();
      enter();
      escape();
      expect(question()).toBeTruthy();
      expect(nameField().value).toBe('OrderCreatedX');
      expect(names(store)).toEqual(['OrderCreated', 'OrderCreated']);
      await user.keyboard('{Enter}');
      expect(names(store)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    });

    it('on one edge it neither writes the value nor reverts the typed text', async () => {
      const user = userEvent.setup();
      const store = newQueueStore([message('m1', 'OrderCreated')], []);

      mount(store, edgeSelection);
      await openDetail(user);
      await user.type(nameField(), 'X');
      enter();
      escape();
      expect(nameField().value).toBe('OrderCreatedX');
      expect(store.getState().canUndo).toBe(false);
      await user.keyboard('{Enter}');
      expect(list(store, 'e1')[0]!.name).toBe('OrderCreatedX');
    });
  });

  it('typed text equals the document value: Esc closes the question and keeps edit mode', async () => {
    const { user, store } = await typed();

    ctrlS();
    await user.keyboard('{Backspace}{Escape}');
    expect(question()).toBeNull();
    expect(editing()).toBe('true');
    expect(document.activeElement).toBe(nameField());
    expect(store.getState().canUndo).toBe(false);
  });
});
