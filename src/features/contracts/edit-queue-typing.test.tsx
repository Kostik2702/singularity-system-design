import { act, cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { flushContractDrafts } from './draft-flush';
import { edge, http, mount, newStore, node, rowButton } from './test-support';

afterEach(cleanup);

const docOf = (store: EditorStore): ContractsFile =>
  (store.getState().contracts as { doc: ContractsFile }).doc;
const list = (store: EditorStore, edgeId: string): Record<string, unknown>[] =>
  (docOf(store).edges[edgeId] ?? []) as unknown as Record<string, unknown>[];
const status = () => within(screen.getByRole('status'));

const message = (id: string, extra: Record<string, unknown> = {}): Contract =>
  ({
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  }) as Contract;

function queueStore(e1: Contract[], e2: Contract[]) {
  return newStore(
    [
      node('s1', 'service', 'Order Service'),
      node('q', 'queue', 'Orders Queue'),
      node('s2', 'service', 'Billing'),
    ],
    [
      edge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      edge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1, e2 },
  );
}

async function openDetail(user: ReturnType<typeof userEvent.setup>) {
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[0]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));
}

const behavior = () => screen.getByLabelText('Behavior') as HTMLTextAreaElement;
const MERGED = /The message matched the message on 1 connection and is now shared/;

describe('SSD-578: описание сообщения очереди сливается при уходе с поля (Д-06, FR-71)', () => {
  it('R3-1: совпадение на время набора не сливает группы и не переписывает чужую копию', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', { description: 'Order created' })],
      [message('m2', { description: 'Order' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.clear(behavior());
    await user.type(behavior(), 'Order');
    expect(behavior().value).toBe('Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    await user.type(behavior(), ' placed');
    expect(behavior().value).toBe('Order placed');
    expect(list(store, 'e1')[0]!['description']).toBe('Order created');
    await user.tab();
    expect(list(store, 'e1')[0]!['description']).toBe('Order placed');
    expect(list(store, 'e2')[0]!['description']).toBe('Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    expect(screen.queryByText(/This message is used on 2 connections/)).toBeNull();
  });

  it('совпало при уходе: слияние и объявление одним шагом, «Отменить» возвращает', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', { description: 'Order created' })],
      [message('m2', { description: 'Order' })],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.clear(behavior());
    await user.type(behavior(), 'Order');
    expect(screen.queryByText(MERGED)).toBeNull();
    await user.tab();
    expect(status().getByText(MERGED)).toBeTruthy();
    expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
    expect(list(store, 'e1')[0]!['description']).toBe('Order');
    await user.click(status().getByRole('button', { name: 'Undo' }));
    expect(list(store, 'e1')[0]!['description']).toBe('Order created');
    expect(list(store, 'e2')[0]!['description']).toBe('Order');
    expect(store.getState().canUndo).toBe(false);
  });

  it('набранное не теряется: переход «К списку» и Ctrl+S вносят текст', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(behavior(), 'B');
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('save'));
    expect(list(store, 'e1')[0]!['description']).toBe('AB');
    await user.type(behavior(), 'C');
    await user.click(screen.getByRole('button', { name: 'Back to list' }));
    expect(screen.getByTestId('contracts-view').dataset['level']).toBe('list');
    expect(list(store, 'e1')[0]!['description']).toBe('ABC');
  });

  it('закрытие окна вносит набранное; повторный сброс ничего не пишет заново', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(behavior(), 'B');
    act(() => flushContractDrafts('leave'));
    expect(list(store, 'e1')[0]!['description']).toBe('AB');
    act(() => store.getState().undo());
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    act(() => flushContractDrafts('leave'));
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    expect(store.getState().canUndo).toBe(false);
  });

  it('поле исчезает без blur (вид размонтирован): набранное вносится', async () => {
    const user = userEvent.setup();
    const store = queueStore([message('m1', { description: 'A' })], []);

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(behavior(), 'B');
    expect(list(store, 'e1')[0]!['description']).toBe('A');
    cleanup();
    expect(list(store, 'e1')[0]!['description']).toBe('AB');
  });

  it('поле блока полей сообщения очереди тоже пишется при уходе', async () => {
    const user = userEvent.setup();
    const store = queueStore(
      [message('m1', { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] })],
      [],
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    const name = screen
      .getAllByLabelText('Field')
      .find((el) => el.hasAttribute('data-field-name'))!;

    await user.type(name, 'X');
    expect(list(store, 'e1')[0]!['payload']).toEqual([
      { id: 'p1', name: 'orderId', type: 'string' },
    ]);
    await user.tab();
    expect(list(store, 'e1')[0]!['payload']).toEqual([
      { id: 'p1', name: 'orderIdX', type: 'string' },
    ]);
  });

  it('контракт не из очереди: запись на каждое нажатие, как раньше', async () => {
    const user = userEvent.setup();
    const store = newStore(
      [node('a', 'client', 'A'), node('b', 'service', 'B')],
      [edge({ id: 'e1', type: 'http', from: 'a', to: 'b' })],
      { e1: [http('c1', { title: 'One' })] },
    );

    mount(store, { kind: 'edge', edgeId: 'e1' });
    await openDetail(user);
    await user.type(screen.getByLabelText('Behavior'), 'xy');
    expect(list(store, 'e1')[0]!['description']).toBe('xy');
  });
});
