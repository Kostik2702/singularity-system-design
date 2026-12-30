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

describe('queue message group size: one queueMessages per command', () => {
  it('a field edit that merges groups: one call and a merge announcement', () => {
    const { result, announce } = setup([message('m1', 'Order created')], [message('m2', 'Order')]);

    result.current.commandsFor('e1', 'm1').set(['description'], 'Order');
    expect(vi.mocked(queueMessages)).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]![0]).toBe('queue.merged:1');
  });

  it('an edit without a merge: one call and no announcement', () => {
    const { result, announce } = setup([message('m1', 'Order created')], [message('m2', 'Order')]);

    result.current.commandsFor('e1', 'm1').set(['description'], 'Other');
    expect(vi.mocked(queueMessages)).toHaveBeenCalledTimes(1);
    expect(announce).not.toHaveBeenCalled();
  });

  it('an edge without a queue: no calls', () => {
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

describe('the number of edges of a message and the number in the merge announcement', () => {
  const named = (id: string, name: string, direction = 'forward'): Contract =>
    ({ ...message(id, 'd'), name, direction }) as Contract;

  const bothRoles = [named('a', 'P'), named('b', 'P', 'backward')];

  it.each([
    ['both roles on one edge', { e1: bothRoles, other: [], links: 1 }],
    ['two edges, two roles on the first', { e1: bothRoles, other: ['c'], links: 2 }],
  ])('%s: groupSize equals the number of edges', (_, { e1, other, links }) => {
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
    ['with a message in two roles on another edge', { own: [], other: ['Paid', 'Paid'], links: 1 }],
    ['within one edge', { own: ['Paid'], other: [], links: 1 }],
    ['a copy on its own edge and on another', { own: ['Paid'], other: ['Paid'], links: 1 }],
  ])('merge %s: N = the number of other edges, at least 1', (_, { own, other, links }) => {
    const { result, announce } = setup(
      [named('m1', 'New'), ...own.map((name, i) => named(`o${i}`, name, 'backward'))],
      other.map((name, i) => named(`x${i}`, name, i === 0 ? 'forward' : 'backward')),
    );

    result.current.commandsFor('e1', 'm1').fixMessage(['name'], 'Paid');
    expect(announce.mock.calls[0]![0]).toBe(`queue.merged:${links}`);
  });
});

describe('the "before" size when the schema changes between render and action', () => {
  it.each([
    [
      'left the schema: the record joined, so there is an announcement',
      { isAppearing: false, description: 'B', said: ['queue.merged:1'] },
    ],
    [
      'appeared in the schema: the group did not grow, so there is no announcement',
      { isAppearing: true, description: 'C', said: [] },
    ],
  ])('an edge of the same message that %s', (_, { isAppearing, description, said }) => {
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
