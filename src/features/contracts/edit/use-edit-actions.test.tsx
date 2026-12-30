import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import { queueMessages } from '@/model/contracts';
import { createNode } from '@/model/fixtures-graph';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import { createEdge, newStore } from '@/features/contracts/test-support';
import { useEditActions } from './use-edit-actions';

vi.mock('@/model/contracts', async (original) => {
  const real = await original<typeof import('@/model/contracts')>();

  return { ...real, queueMessages: vi.fn(real.queueMessages) };
});

function message(id: string, description: string): Contract {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    description,
  } as Contract;
}

function setup(e1: Contract[], e2: Contract[]) {
  const store = newStore(
    [createNode('s1', 'service'), createNode('q', 'queue'), createNode('s2', 'service')],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
    ],
    { e1, e2 },
  );
  const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();
  const announce = vi.fn();
  const { result } = renderHook(() =>
    useEditActions({
      store,
      slice,
      t: (key, options) => `${key}:${String(options?.['count'] ?? '')}`,
      announce,
    }),
  );

  vi.mocked(queueMessages).mockClear();

  return { store, result, announce };
}

describe('SSD-550: размер группы сообщений очереди - один queueMessages на команду', () => {
  it('правка поля, сливающая группы: один вызов и объявление слияния', () => {
    const { result, announce } = setup([message('m1', 'Order created')], [message('m2', 'Order')]);

    result.current.commandsFor('e1', 'm1').set(['description'], 'Order');
    expect(vi.mocked(queueMessages)).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]![0]).toBe('queue.merged:1');
  });

  it('правка без слияния: один вызов и без объявления', () => {
    const { result, announce } = setup([message('m1', 'Order created')], [message('m2', 'Order')]);

    result.current.commandsFor('e1', 'm1').set(['description'], 'Other');
    expect(vi.mocked(queueMessages)).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('связь без очереди: ни одного вызова', () => {
    const store = newStore(
      [createNode('s1', 'service'), createNode('s2', 'service')],
      [createEdge({ id: 'e1', type: 'http', from: 's1', to: 's2' })],
      { e1: [{ id: 'h1', form: 'http', method: 'GET', path: '/a' } as unknown as Contract] },
    );
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();
    const { result } = renderHook(() =>
      useEditActions({ store, slice, t: (key) => key, announce: vi.fn() }),
    );

    vi.mocked(queueMessages).mockClear();
    result.current.commandsFor('e1', 'h1').set(['description'], 'x');
    expect(vi.mocked(queueMessages)).not.toHaveBeenCalled();
  });
});

describe('SSD-815: число связей сообщения и число в объявлении о слиянии', () => {
  const named = (id: string, name: string, direction = 'forward'): Contract =>
    ({ ...message(id, 'd'), name, direction }) as Contract;

  const bothRoles = [named('a', 'P'), named('b', 'P', 'backward')];

  it.each([
    ['обе роли на одной связи', { e1: bothRoles, other: [], links: 1 }],
    ['две связи, на первой две роли', { e1: bothRoles, other: ['c'], links: 2 }],
  ])('%s: groupSize равен числу связей', (_, { e1, other, links }) => {
    const { result } = setup(
      e1,
      other.map((id) => named(id, 'P')),
    );
    const row = { read: { isKnown: true, contract: e1[0] }, contractId: 'a', description: {} };
    const data = result.current.dataFor(
      { ...row, hasDuplicateId: false } as never,
      { id: 'e1', queueEnd: 'to', from: { name: 'S' }, to: { name: 'Q' } } as never,
    );

    expect(data?.queue?.groupSize).toBe(links);
  });

  it.each([
    ['с сообщением в двух ролях на другой связи', { own: [], other: ['Paid', 'Paid'], links: 1 }],
    ['внутри одной связи', { own: ['Paid'], other: [], links: 1 }],
    ['копия на своей связи и на другой', { own: ['Paid'], other: ['Paid'], links: 1 }],
  ])('слияние %s: N = число других связей, не меньше 1', (_, { own, other, links }) => {
    const { result, announce } = setup(
      [named('m1', 'New'), ...own.map((name, i) => named(`o${i}`, name, 'backward'))],
      other.map((name, i) => named(`x${i}`, name, i === 0 ? 'forward' : 'backward')),
    );

    result.current.commandsFor('e1', 'm1').fixMessage(['name'], 'Paid');
    expect(announce.mock.calls[0]![0]).toBe(`queue.merged:${links}`);
  });
});

describe('SSD-858: размер «до» при смене схемы между отрисовкой и действием', () => {
  it.each([
    [
      'ушла из схемы: запись присоединилась - объявление есть',
      { isAppearing: false, description: 'B', said: ['queue.merged:1'] },
    ],
    [
      'появилась в схеме: группа не выросла - объявления нет',
      { isAppearing: true, description: 'C', said: [] },
    ],
  ])('связь того же сообщения %s', (_, { isAppearing, description, said }) => {
    const store = newStore(
      [createNode('s1', 'service'), createNode('q', 'queue'), createNode('s2', 'service')],
      [
        createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
        createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
        createEdge({ id: 'e3', type: 'async', from: 'q', to: 's2' }),
      ],
      { e1: [message('m1', 'A')], e2: [message('m2', 'A')], e3: [message('m3', 'B')] },
    );
    const docNow = () => (store.getState().contracts as { doc: unknown }).doc;
    const removeE2 = () => store.getState().dispatch({ type: 'removeEdges', ids: ['e2'] });

    if (isAppearing) {
      removeE2();
    }

    const doc = docNow();
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();
    const announce = vi.fn();
    const { result } = renderHook(() =>
      useEditActions({
        store,
        slice,
        t: (key, options) => `${key}:${String(options?.['count'] ?? '')}`,
        announce,
      }),
    );

    if (isAppearing) {
      store.getState().undo();
    } else {
      removeE2();
    }

    expect(docNow()).toBe(doc);
    result.current.commandsFor('e1', 'm1').set(['description'], description);
    expect(announce.mock.calls.map((call) => call[0])).toEqual(said);
  });
});
