import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLayoutEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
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
  contractsDocOf,
  newQueueStore,
} from '@/features/contracts/test-support';

afterEach(cleanup);

const edgeSelection: ContractSelection = { kind: 'edge', edgeId: 'e1' };

function list(store: EditorStore, edgeId = 'e1'): Record<string, unknown>[] {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
}

function field(name: string, id: string): Record<string, unknown> {
  return {
    id,
    name,
    type: 'string',
  };
}

function message(id: string, name: string, extra: Record<string, unknown> = {}): Contract {
  return { id, form: 'async', name, channel: 'orders', direction: 'forward', ...extra } as Contract;
}

async function openDetail(
  user: ReturnType<typeof userEvent.setup>,
  index = 0,
  { isEditing = true } = {},
) {
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[index]!));

  if (isEditing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }
}

describe('creating a contract: six forms', () => {
  const CASES = [
    ['http', 'client', 'service', 'Path'],
    ['grpc', 'client', 'service', 'Service'],
    ['websocket', 'client', 'service', 'First message'],
    ['async', 'service', 'service', 'Message name'],
    ['data', 'service', 'database', 'Data object'],
    ['generic', 'service', 'service', 'Operation name'],
  ] as const;

  for (const [form, from, to, first] of CASES) {
    it(`${form}: "Add contract" creates a contract of the form with defaults, focus is "${first}"`, async () => {
      const user = userEvent.setup();
      const store = newStore(
        [createNode('a', from, 'A'), createNode('b', to, 'B')],
        [createEdge({ id: 'e1', type: form, from: 'a', to: 'b' })],
        {
          e1: [],
        },
      );

      mount(store, edgeSelection);
      await user.click(await screen.findByRole('button', { name: 'Add contract' }));
      expect(list(store)).toHaveLength(1);
      expect(list(store)[0]).toMatchObject({ form, id: expect.stringMatching(/^c_/) });
      expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(first)));
    });
  }

  it('HTTP: method GET, empty path give the "not filled in" note', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [],
      },
    );

    mount(store, edgeSelection);
    await user.click(await screen.findByRole('button', { name: 'Add contract' }));
    expect(list(store)[0]).toMatchObject({ method: 'GET', path: '' });
    expect(screen.getByText(/Contract not filled in: path/)).toBeTruthy();
  });
});

describe('typing into a field', () => {
  const webStore = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [http('c1', { path: '' })],
      },
    );

  it('typing text: one command per key press, the whole typing is one history step', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(screen.getByLabelText('Path'), 'abc');
    expect(list(store)[0]!['path']).toBe('abc');
    expect(store.getState().canUndo).toBe(true);
    act(() => store.getState().undo());
    expect(list(store)[0]!['path']).toBe('');
    expect(store.getState().canUndo).toBe(false);
  });

  it('an example is saved as typed: spaces and blank lines', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    fireEvent.change(screen.getByLabelText('Request body example'), {
      target: { value: '  a\n\n b  ' },
    });
    expect(list(store)[0]!['example']).toBe('  a\n\n b  ');
    expect(screen.getByText(/Example is not JSON/)).toBeTruthy();
  });

  it('an empty optional field removes the key; a required one stays an empty string', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { contentType: 'text/plain', title: 'T' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.clear(screen.getByLabelText('Content type'));
    expect(Object.hasOwn(list(store)[0]!, 'contentType')).toBe(false);
    await user.clear(screen.getByLabelText('Path'));
    expect(list(store)[0]!['path']).toBe('');
  });

  it('an empty "Content type" shows the sample, and only it; the sample is not a value', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    const input = screen.getByLabelText('Content type');

    expect(input.getAttribute('placeholder')).toBe('application/json');
    const sampled = [...document.querySelectorAll('[placeholder]')];

    expect(sampled).toEqual([input]);
    await user.click(input);
    await user.tab();
    expect(Object.hasOwn(list(store)[0]!, 'contentType')).toBe(false);
    expect(store.getState().canUndo).toBe(false);
  });

  it('field block: add, rename, toggle "Req.", delete; a warning about a repeated name', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add field: Path parameters' }));
    await user.click(screen.getByRole('button', { name: 'Add field: Path parameters' }));
    const names = screen.getAllByLabelText('Field');

    await user.type(names[0]!, 'id');
    await user.type(names[1]!, 'id');
    expect(screen.getAllByText(/Name repeats: id/)).toHaveLength(2);
    await user.click(screen.getAllByRole('switch', { name: 'Req.' })[0]!);
    expect((list(store)[0]!['pathParams'] as { required?: boolean }[])[0]!.required).toBe(true);
    await user.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(list(store)[0]!['pathParams']).toHaveLength(1);
  });

  it('HTTP responses: the code takes digits only, a card is added and removed', async () => {
    const user = userEvent.setup();
    const store = webStore();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add response' }));
    const code = screen.getByLabelText('Code');

    await user.type(code, '4x04');
    expect((list(store)[0]!['responses'] as { status?: number }[])[0]!.status).toBe(404);
    await user.click(screen.getByRole('button', { name: /^Delete response/ }));
    expect(list(store)[0]!['responses']).toHaveLength(0);
  });
});

describe('deletion', () => {
  const two = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })],
      },
    );

  it('the button deletes without a dialog; the "Contract deleted" announcement with "Undo" brings it back', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Delete contract' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2']);
    expect(withinStatus().getByText('Contract deleted')).toBeTruthy();
    await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
    expect(list(store).map((contract) => contract['id'])).toEqual(['c1', 'c2']);
  });

  it('Delete and Backspace on a row delete', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await focusRow(rows[0]!);
    await user.keyboard('{Delete}');
    expect(list(store).map((contract) => contract['id'])).toEqual(['c2']);
    rowButton(screen.getByTestId('contract-row')).focus();
    await user.keyboard('{Backspace}');
    expect(list(store)).toHaveLength(0);
  });

  it('deleting the open contract: the list, one announcement with "Undo"', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    await user.click(screen.getByRole('button', { name: 'Delete contract' }));
    await waitFor(() => expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list'));
    expect(screen.getAllByTestId('contracts-announcement')).toHaveLength(1);
    expect(withinStatus().getByRole('button', { name: 'Undo' })).toBeTruthy();
  });

  it('in a chain: neither buttons nor Delete', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated')], [message('m2', 'OrderCreated')]);

    mount(store, { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] });
    const row = await screen.findByTestId('contract-row');

    for (const name of ['Add contract', 'Add message', 'Duplicate', 'Delete contract', 'Edit']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }

    await focusRow(row);
    await user.keyboard('{Delete}{Backspace}');
    expect(list(store, 'e1')).toHaveLength(1);
    await user.click(rowButton(row));
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete contract' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });
});

describe('duplication', () => {
  const SUFFIX = { en: '(copy)', ru: '(копия)', uk: '(копія)' } as const;

  for (const language of ['en', 'ru', 'uk'] as const) {
    it(`${language}: the copy follows the source with the suffix "${SUFFIX[language]}"`, async () => {
      const user = userEvent.setup();
      const store = newStore(
        [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
        [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
        { e1: [http('c1', { title: 'One' }), http('c2', { title: 'Two' })] },
      );

      mount(store, edgeSelection, { language });
      const rows = await screen.findAllByTestId('contract-row');

      await user.click(within(rows[0]!).getAllByRole('button')[3]!);
      expect(list(store).map((contract) => contract['title'])).toEqual([
        'One',
        `One ${SUFFIX[language]}`,
        'Two',
      ]);
      expect(list(store)[1]!['id']).not.toBe('c1');
    });
  }

  it('a queue message: "Copy" is added to the name, it is another message', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['name'])).toEqual([
      'OrderCreated',
      'OrderCreatedCopy',
    ]);
  });
});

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

describe('other forms: editing parts', () => {
  it('gRPC: an error is added with a status; WebSocket: a response with the reverse direction', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [
        createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' }),
        createEdge({ id: 'e2', type: 'websocket', from: 'a', to: 'b' }),
      ],
      {
        e1: [{ id: 'g1', form: 'grpc', service: 'S', method: 'M', call: 'unary' } as Contract],
        e2: [
          {
            id: 'w1',
            form: 'websocket',
            message: { name: 'hello', direction: 'forward' },
          } as Contract,
        ],
      },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add error' }));
    expect((list(store)[0]!['errors'] as { status: string }[])[0]!.status).toBe('UNKNOWN');
    cleanup();
    mount(store, { kind: 'edge', edgeId: 'e2' });
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add reply' }));
    expect(list(store, 'e2')[0]!['replies']).toMatchObject([{ name: '', direction: 'backward' }]);
  });

  it('unknown form: there is no "Edit"', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [{ id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract] },
    );

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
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

describe('"Duplicate" opens the detail of the copy in edit mode', () => {
  const two = () =>
    newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      {
        e1: [
          http('c1', { path: '/one', title: 'One' }),
          http('c2', { path: '/two', title: 'Two' }),
        ],
      },
    );
  const detail = () => screen.getByTestId('contract-detail');

  it('from a list row: the copy follows the source, its detail is in edit mode, the first required field focused', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    const rows = await screen.findAllByTestId('contract-row');

    await user.click(within(rows[0]!).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['title'])).toEqual(['One', 'One (copy)', 'Two']);
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('detail');
    expect(detail().dataset['editing']).toBe('true');
    expect(detail().textContent).toContain('One (copy)');
    // A copy is opened for editing, so the first field takes the focus
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Path')));
  });

  it('from a detail opened for reading: the copy opens in edit mode', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user, 0, { isEditing: false });
    expect(detail().dataset['editing']).toBe('false');
    await user.click(await screen.findByRole('button', { name: 'Duplicate' }));
    expect(list(store)[1]!['title']).toBe('One (copy)');
    expect(detail().textContent).toContain('One (copy)');
    expect(detail().dataset['editing']).toBe('true');
  });

  it('from a detail in edit mode: the copy is in edit mode (control)', async () => {
    const user = userEvent.setup();
    const store = two();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(detail().textContent).toContain('One (copy)');
    expect(detail().dataset['editing']).toBe('true');
  });

  it('unknown form: the copy opens for reading (it has no edit mode)', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [{ id: 'x1', form: 'soap', title: 'Old' } as unknown as Contract] },
    );

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store)).toHaveLength(2);
    expect(detail().dataset['editing']).toBe('false');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('a queue message in a list row: the "Copy" copy is open in edit mode', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'OrderCreated', { title: 'T' })], []);

    mount(store, edgeSelection);
    const row = await screen.findByTestId('contract-row');

    await user.click(within(row).getByRole('button', { name: 'Duplicate' }));
    expect(list(store).map((contract) => contract['name'])).toEqual([
      'OrderCreated',
      'OrderCreatedCopy',
    ]);
    expect(detail().dataset['editing']).toBe('true');
    expect((screen.getByLabelText('Message name') as HTMLInputElement).value).toBe(
      'OrderCreatedCopy',
    );
  });
});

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

describe('the "name"/"channel" draft when the field disappears without blur', () => {
  const same = { title: 'Created' };
  const nameField = () => screen.getByLabelText('Message name') as HTMLInputElement;
  const channelField = () => screen.getByLabelText('Channel') as HTMLInputElement;
  const screenFor = (store: EditorStore, selection: ContractSelection) => (
    <ContractsScreen
      store={store}
      selection={selection}
      renderFrame={frame}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={vi.fn(() => Promise.resolve({ copy: null }))}
      onSelectionChange={vi.fn()}
    />
  );
  const single = () =>
    newQueueStore([message('m1', 'OrderCreated', same)], [message('m2', 'Other', { title: 'x' })]);
  const group = () =>
    newQueueStore([message('m1', 'OrderCreated', same)], [message('m2', 'OrderCreated', same)]);
  const ctrlS = () => fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true });

  it('group of 1: the frame changed the selection, the field focused: the typed text is already in the model', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    expect(document.activeElement).toBe(nameField());
    view.rerender(screenFor(store, { kind: 'edge', edgeId: 'e2' }));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreatedX');
  });

  it('group of 1: the view is unmounted, "Channel" has typed text: the value is in the model', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(channelField(), '-v2');
    expect(document.activeElement).toBe(channelField());
    view.unmount();
    expect(list(store, 'e1')[0]!['channel']).toBe('orders-v2');
  });

  it('group of 1: leaving after the commit does not write a second time (one history step)', async () => {
    const user = userEvent.setup();
    const store = single();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    await user.tab();
    act(() => store.getState().undo());
    view.unmount();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
  });

  it('group of more than 1: a selection change means "Revert", no mass rename', async () => {
    const user = userEvent.setup();
    const store = group();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(nameField(), 'X');
    view.rerender(screenFor(store, { kind: 'edge', edgeId: 'e2' }));
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(store.getState().canUndo).toBe(false);
  });

  it('group of more than 1: unmounting means "Revert"', async () => {
    const user = userEvent.setup();
    const store = group();
    const view = mount(store, edgeSelection);

    await openDetail(user);
    await user.type(channelField(), 'X');
    view.unmount();
    expect(list(store, 'e1')[0]!['channel']).toBe('orders');
    expect(list(store, 'e2')[0]!['channel']).toBe('orders');
  });

  it('closing the window (beforeunload), group of 1: the typed text is in the model; group of more than 1: no', async () => {
    const user = userEvent.setup();
    const one = single();

    mount(one, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    act(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(list(one, 'e1')[0]!['name']).toBe('OrderCreatedX');
    cleanup();
    const many = group();

    mount(many, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    act(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    expect(list(many, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(many, 'e2')[0]!['name']).toBe('OrderCreated');
  });

  it('Ctrl+S, group of 1: the name is in the model before the editor save handler, the field stays focused', async () => {
    const user = userEvent.setup();
    const store = single();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    let seen: unknown = null;
    const onSave = () => {
      seen = list(store, 'e1')[0]!['name'];
    };

    window.addEventListener('keydown', onSave); // Like useEditorShortcuts: the window, on bubbling
    ctrlS();
    window.removeEventListener('keydown', onSave);
    expect(seen).toBe('OrderCreatedX');
    expect(document.activeElement).toBe(nameField());
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
  });

  it('Ctrl+S, group of more than 1: the question opens, the model is untouched, focus and mode stay', async () => {
    const user = userEvent.setup();
    const store = group();

    mount(store, edgeSelection);
    await openDetail(user);
    await user.type(nameField(), 'X');
    ctrlS();
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreated');
    expect(document.activeElement).toBe(nameField());
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(list(store, 'e2')[0]!['name']).toBe('OrderCreatedX');
  });

  it('Ctrl+S without a draft and with Shift: writes nothing', async () => {
    const user = userEvent.setup();
    const store = single();

    mount(store, edgeSelection);
    await openDetail(user);
    ctrlS();
    await user.type(nameField(), 'X');
    fireEvent.keyDown(nameField(), { key: 's', code: 'KeyS', ctrlKey: true, shiftKey: true });
    expect(list(store, 'e1')[0]!['name']).toBe('OrderCreated');
    expect(screen.queryByText(/Rename the message on/)).toBeNull();
  });
});

describe('editor defects', () => {
  it('after "Add field" the name of the new field is focused; in a block with fields, of the last one', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { path: '/x' })] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    await user.click(screen.getByRole('button', { name: 'Add field: Request body' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Field')));
    await user.click(screen.getByRole('button', { name: 'Add field: Request body' }));
    const names = screen.getAllByLabelText('Field');

    await waitFor(() => expect(document.activeElement).toBe(names[1]));
  });

  it('two gRPC errors with one status both show "Status repeats"; different ones do not', async () => {
    const user = userEvent.setup();
    const errors = (left: string, right: string) => [
      { id: 'p1', status: left },
      { id: 'p2', status: right },
    ];
    const grpc = (list: unknown) =>
      ({
        id: 'g1',
        form: 'grpc',
        service: 'S',
        method: 'M',
        call: 'unary',
        errors: list,
      }) as Contract;
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
      { e1: [grpc(errors('NOT_FOUND', 'NOT_FOUND'))] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.getAllByText('Status repeats')).toHaveLength(2);
    cleanup();
    const other = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'grpc', from: 'a', to: 'b' })],
      { e1: [grpc(errors('NOT_FOUND', 'UNKNOWN'))] },
    );

    mount(other, edgeSelection);
    await openDetail(user);
    expect(screen.queryByText('Status repeats')).toBeNull();
  });

  it('Async without a queue has a direction choice; "against the arrow" writes backward', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'service', 'Orders'), createNode('b', 'service', 'Payments')],
      [createEdge({ id: 'e1', type: 'async', from: 'a', to: 'b' })],
      { e1: [message('m1', 'RefundRequested')] },
    );

    mount(store, edgeSelection);
    await openDetail(user);
    const group = screen.getByRole('group', { name: 'Direction' });

    expect(within(group).getByRole('radio', { name: 'Orders → Payments' })).toBeTruthy();
    await user.click(within(group).getByRole('radio', { name: 'Payments → Orders' }));
    expect(list(store)[0]!['direction']).toBe('backward');
  });

  it('an edge with a queue has no direction choice, the role stays (control)', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([message('m1', 'A')], []);

    mount(store, edgeSelection);
    await openDetail(user);
    expect(screen.queryByRole('group', { name: 'Direction' })).toBeNull();
    expect(screen.getByRole('group', { name: /Role/ })).toBeTruthy();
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

describe('the "Add message" dialog offers no repeat id and copies the record it shows', () => {
  const open = async (store: EditorStore) => {
    const user = userEvent.setup();

    mount(store, edgeSelection);
    await user.click(await screen.findByRole('button', { name: 'Add message' }));

    return { user, dialog: await screen.findByRole('dialog') };
  };

  it('a repeat id (with another name) is not shown; picking the first record copies it', async () => {
    const store = newQueueStore(
      [],
      [message('x', 'Alpha', { channel: 'a' }), message('x', 'Beta', { channel: 'b' })],
    );
    const { user, dialog } = await open(store);

    expect(within(dialog).queryByRole('radio', { name: /Beta/ })).toBeNull();
    await user.click(within(dialog).getByRole('radio', { name: /Alpha/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Add' }));
    expect(list(store, 'e1')[0]).toMatchObject({ name: 'Alpha', channel: 'a' });
  });

  it('records with different ids, the same name and channel but different content are still two groups', async () => {
    const store = newQueueStore(
      [],
      [message('x', 'Same', { note: '1' }), message('y', 'Same', { note: '2' })],
    );
    const { dialog } = await open(store);

    expect(within(dialog).getAllByRole('radio', { name: /Same/ })).toHaveLength(2);
  });
});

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
