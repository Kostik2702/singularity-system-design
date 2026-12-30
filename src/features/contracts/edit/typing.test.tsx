import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { createNode } from '@/model/fixtures-graph';
import { ContractsScreen } from '@/features/contracts/contracts-screen';
import {
  createEdge,
  frame,
  http,
  mount,
  newStore,
  newQueueStore,
} from '@/features/contracts/test-support';
import { edgeSelection, list, message, openDetail } from './testing/contract-list';

afterEach(cleanup);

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
