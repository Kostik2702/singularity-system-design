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

describe('SSD-578: описание сообщения очереди сливается при уходе с поля (Д-06, FR-71)', () => {
  it('R3-1: совпадение на время набора не сливает группы и не переписывает чужую копию', async () => {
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

  it('совпало при уходе: слияние и объявление одним шагом, «Отменить» возвращает', async () => {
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

  it('набранное не теряется: переход «К списку» и Ctrl+S вносят текст', async () => {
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

  it('закрытие окна вносит набранное; повторный сброс ничего не пишет заново', async () => {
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

  it('поле исчезает без blur (вид размонтирован): набранное вносится', async () => {
    const user = userEvent.setup();
    const store = newQueueStore([createOrderMessage('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openContractEditor(user);
    await user.type(behavior(), 'B');
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('A');
    cleanup();
    expect(contractsOfEdge(store, 'e1')[0]!['description']).toBe('AB');
  });

  it('поле блока полей сообщения очереди тоже пишется при уходе', async () => {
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

  it('контракт не из очереди: запись на каждое нажатие, как раньше', async () => {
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
