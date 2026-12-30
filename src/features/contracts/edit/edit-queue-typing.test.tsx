import { act, cleanup, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { contractsOfEdge } from '@/editor/core/test-support';
import { withinStatus } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';
import {
  createEdge,
  http,
  mount,
  newStore,
  newQueueStore,
  createOrderMessage,
  openContractEditor,
} from '@/features/contracts/test-support';
import { flushContractDrafts } from './draft-flush';

afterEach(cleanup);

function behavior() {
  return screen.getByLabelText('Behavior') as HTMLTextAreaElement;
}

const MERGED = /The message matched the message on 1 connection and is now shared/;

describe('a queue message description merges when the field is left', () => {
  it('a match while typing does not merge the groups and does not overwrite the other copy', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [createOrderMessage('m1', { description: 'Order created' })],
      [createOrderMessage('m2', { description: 'Order' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.clear(behavior());
    await user.type(behavior(), 'Order');
    expect(behavior().value).toBe('Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    await user.type(behavior(), ' placed');
    expect(behavior().value).toBe('Order placed');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('Order created');
    await user.tab();
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('Order placed');
    expect(contractsOfEdge(store, 'e2')[0]!['description']).toBe('Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    expect(screen.queryByText(/This message is used on 2 connections/)).toBeNull();
  });

  it('matched on leaving: merge and announcement in one step, "Undo" brings it back', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [createOrderMessage('m1', { description: 'Order created' })],
      [createOrderMessage('m2', { description: 'Order' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.clear(behavior());
    await user.type(behavior(), 'Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    await user.tab();
    expect(withinStatus().getByText(MERGED)).toBeTruthy();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('Order');
    await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('Order created');
    expect(contractsOfEdge(store, 'e2')[0]!['description']).toBe('Order');
    expect(store.getState().canUndo).toBe(false);
  });

  it('typed text is not lost: "Back to list" and Ctrl+S commit it', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('save'));
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('AB');
    await user.type(behavior(), 'C');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('ABC');
  });

  it('closing the window commits the typed text; a repeated flush writes nothing again', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');
    act(() => flushContractDrafts('leave'));
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('AB');
    act(() => store.getState().undo());
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('leave'));
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('the field disappears without blur (the view is unmounted): the typed text is committed', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    cleanup();
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('AB');
  });

  it('a field of a queue message field block is also written on leaving', async () => {
    const user = userEvent.setup();
    const store = newQueueStore(
      [createOrderMessage('m1', { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] })],
      [],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    const name = screen
      .getAllByLabelText('Field')
      .find((element) => element.hasAttribute('data-field-name'))!;

    await user.type(name, 'X');
    expect(contractsOfEdge(store, 'e1')[0]!['payload']).toEqual([
      { id: 'p1', name: 'orderId', type: 'string' },
    ]);
    await user.tab();
    expect(contractsOfEdge(store, 'e1')[0]!['payload']).toEqual([
      { id: 'p1', name: 'orderIdX', type: 'string' },
    ]);
  });

  it('a contract not from a queue: a write on every key press, as before', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [createNode('a', 'client', 'A'), createNode('b', 'service', 'B')],
      [createEdge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { title: 'One' })] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(screen.getByLabelText('Behavior'), 'xy');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('xy');
  });
});
