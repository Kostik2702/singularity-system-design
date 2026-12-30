import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { addEdge, removeEdges, removeNodes, reverseEdge, updateEdge } from '@/model/ops/index';
import { base, expectRejected, run } from './testing/base-graph';

describe('addEdge', () => {
  it('adds the edge and an empty layout entry', () => {
    const next = run((draft) => addEdge(draft, { id: 'e9', type: 'grpc', from: 'c', to: 'a' }));

    expect(next.edges[3]).toEqual({
      id: 'e9',
      type: 'grpc',
      from: { node: 'c' },
      to: { node: 'a' },
    });
    expect(next.layout.edges['e9']).toEqual({ waypoints: [] });
  });

  it('allows several edges between the same pair, in both directions', () => {
    const next = run((draft) => {
      addEdge(draft, { id: 'p1', type: 'http', from: 'a', to: 'b' });
      addEdge(draft, { id: 'p2', type: 'http', from: 'a', to: 'b' });
      addEdge(draft, { id: 'p3', type: 'http', from: 'b', to: 'a' });
    });

    expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3', 'p1', 'p2', 'p3']);
  });

  it('accepts an edge from a node to itself, with an empty layout entry', () => {
    const next = run((draft) => addEdge(draft, { id: 'e9', type: 'http', from: 'a', to: 'a' }));

    expect(next.edges[3]).toEqual({
      id: 'e9',
      type: 'http',
      from: { node: 'a' },
      to: { node: 'a' },
    });
    expect(next.layout.edges['e9']).toEqual({ waypoints: [] });
  });

  it('allows several loops on one node, next to its ordinary edges', () => {
    const next = run((draft) => {
      addEdge(draft, { id: 'l1', type: 'http', from: 'a', to: 'a' });
      addEdge(draft, { id: 'l2', type: 'async', from: 'a', to: 'a' });
    });

    expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3', 'l1', 'l2']);
  });

  it('still rejects a loop on a node that does not exist', () => {
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'e9', type: 't', from: 'nope', to: 'nope' }),
    );
  });

  it('a loop is removed with its node, and its layout entry too', () => {
    const next = run((draft) => {
      addEdge(draft, { id: 'l1', type: 'http', from: 'c', to: 'c' });
      removeNodes(draft, ['c']);
    });

    expect(next.edges.map((edge) => edge.id)).toEqual(['e1']);
    expect(next.layout.edges['l1']).toBeUndefined();
  });

  it('rejects an end that is not a node', () => {
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'e9', type: 't', from: 'nope', to: 'a' }),
    );
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'e9', type: 't', from: 'a', to: 'nope' }),
    );
    expectRejected('unknown_node', (draft) =>
      addEdge(draft, { id: 'e9', type: 't', from: 'a', to: 'e1' }),
    );
  });

  it('rejects an id taken by an edge or by a node', () => {
    expectRejected('duplicate_id', (draft) =>
      addEdge(draft, { id: 'e1', type: 't', from: 'a', to: 'b' }),
    );
    expectRejected('duplicate_id', (draft) =>
      addEdge(draft, { id: 'c', type: 't', from: 'a', to: 'b' }),
    );
  });
});

describe('addEdge: invalid id', () => {
  it('rejects an empty id and the reserved id', () => {
    expectRejected('invalid_id', (draft) =>
      addEdge(draft, { id: '', type: 't', from: 'a', to: 'b' }),
    );

    for (const id of ['__proto__', 'constructor', 'prototype']) {
      expectRejected('invalid_id', (draft) =>
        addEdge(draft, { id, type: 't', from: 'a', to: 'b' }),
      );
    }

    expect(() =>
      run((draft) => addEdge(draft, { id: 'toString', type: 't', from: 'a', to: 'b' })),
    ).not.toThrow();
  });

  it('is checked before unknown_node, for a loop as well', () => {
    expectRejected('invalid_id', (draft) =>
      addEdge(draft, { id: '', type: 't', from: 'a', to: 'a' }),
    );
    expectRejected('invalid_id', (draft) =>
      addEdge(draft, { id: '', type: 't', from: 'nope', to: 'a' }),
    );
  });
});

describe('updateEdge', () => {
  it('changes type, name, description and props', () => {
    const next = run((draft) =>
      updateEdge(draft, 'e1', {
        type: 'grpc',
        name: ' Calls ',
        description: ' d ',
        props: { qos: 1 },
      }),
    );

    expect(next.edges[0]).toEqual({
      id: 'e1',
      type: 'grpc',
      from: { node: 'a' },
      to: { node: 'b' },
      futureEdge: true,
      name: 'Calls',
      description: 'd',
      props: { qos: 1 },
    });
  });

  it('removes name and description keys when they are empty after trim', () => {
    const next = run((draft) => updateEdge(draft, 'e2', { name: '', description: '   ' }));

    expect(next.edges[1]).toEqual({
      id: 'e2',
      type: 'http',
      from: { node: 'b' },
      to: { node: 'c' },
    });
    expect('name' in (next.edges[1] ?? {})).toBe(false);
    expect('description' in (next.edges[1] ?? {})).toBe(false);
  });

  it('keeps unknown keys of the edge and the order of existing keys', () => {
    const next = run((draft) => updateEdge(draft, 'e1', { type: 'x', name: 'n' }));

    expect(next.edges[0]?.['futureEdge']).toBe(true);
    expect(Object.keys(next.edges[0] ?? {})).toEqual([
      'id',
      'type',
      'from',
      'to',
      'futureEdge',
      'name',
    ]);
  });

  it('rejects an unknown edge', () => {
    expectRejected('not_found', (draft) => updateEdge(draft, 'nope', { name: 'X' }));
    expectRejected('not_found', (draft) => updateEdge(draft, 'a', { name: 'X' }));
  });
});

describe('reverseEdge', () => {
  const withDetail = (): SchemaFile => {
    const schema = base();
    const [e1, e2] = schema.edges as [SchemaEdge, SchemaEdge];

    e1.from = { node: 'a', port: 'out', futureEnd: 1 };
    e1.to = { node: 'b', port: 'in' };
    e1.name = 'Calls';
    e1.description = 'd';
    e1.props = { qos: 1 };
    e1.contractCount = 3;
    e2.contractCount = 1;
    schema.layout.edges['e2'] = {
      waypoints: [
        { x: 1, y: 1 },
        { x: 2, y: 2 },
        { x: 3, y: 3 },
      ],
      futureLayout: true,
    };
    delete schema.layout.edges['e3'];

    return schema;
  };

  const reversed = (id: string, source = withDetail()): SchemaFile =>
    produce(source, (draft) => reverseEdge(draft, id));

  it('swaps from and to whole, ports and their unknown keys included', () => {
    const next = reversed('e1');

    expect(next.edges[0]!.from).toEqual({ node: 'b', port: 'in' });
    expect(next.edges[0]!.to).toEqual({ node: 'a', port: 'out', futureEnd: 1 });
  });

  it('an end without a port stays without one', () => {
    const next = reversed('e3');

    expect(next.edges[2]!.from).toEqual({ node: 'c' });
    expect(next.edges[2]!.to).toEqual({ node: 'a' });
    expect('port' in next.edges[2]!.from).toBe(false);
  });

  it('puts the bends in the opposite order and keeps the other keys of the layout entry', () => {
    const next = reversed('e2');

    expect(next.layout.edges['e2']).toEqual({
      waypoints: [
        { x: 3, y: 3 },
        { x: 2, y: 2 },
        { x: 1, y: 1 },
      ],
      futureLayout: true,
    });
  });

  it('one bend, no bends and no layout entry: nothing to turn, no entry is created', () => {
    expect(reversed('e1').layout.edges['e1']).toEqual({ waypoints: [] });
    const one = withDetail();

    one.layout.edges['e2'] = { waypoints: [{ x: 9, y: 9 }] };
    expect(reversed('e2', one).layout.edges['e2']).toEqual({ waypoints: [{ x: 9, y: 9 }] });
    const next = reversed('e3');

    expect(Object.hasOwn(next.layout.edges, 'e3')).toBe(false);
    expect(next.layout.edges).toEqual(withDetail().layout.edges);
  });

  it('two bends, the smallest list that turns: they swap places', () => {
    const two = withDetail();

    two.layout.edges['e2'] = {
      waypoints: [
        { x: 1, y: 2 },
        { x: 3, y: 4 },
      ],
    };
    expect(reversed('e2', two).layout.edges['e2']).toEqual({
      waypoints: [
        { x: 3, y: 4 },
        { x: 1, y: 2 },
      ],
    });
  });

  it('does not touch name, description, props, contractCount, unknown keys, key order, other edges, nodes and layout of nodes', () => {
    const source = withDetail();
    const next = reversed('e1', source);
    const { from, to, ...rest } = next.edges[0]!;
    const { from: originalFrom, to: originalTo, ...rest0 } = source.edges[0]!;

    expect({ from, to }).toEqual({ from: originalTo, to: originalFrom });
    expect(rest).toEqual(rest0);
    expect(rest).toMatchObject({ name: 'Calls', contractCount: 3, futureEdge: true });
    expect(Object.keys(next.edges[0]!)).toEqual(Object.keys(source.edges[0]!));
    expect(next.edges.slice(1)).toEqual(source.edges.slice(1));
    expect(next.nodes).toEqual(source.nodes);
    expect(next.layout.nodes).toEqual(source.layout.nodes);
    expect(next.layout.edges).toEqual(source.layout.edges);
    const topLevel = (schema: SchemaFile) =>
      Object.fromEntries(
        Object.entries(schema).filter(([key]) => key !== 'edges' && key !== 'layout'),
      );

    expect(topLevel(next)).toEqual(topLevel(source));
  });

  it('twice gives the schema back, for every edge, as an equal value and as the same text', () => {
    const source = withDetail();

    for (const { id } of source.edges) {
      const once = reversed(id, source);

      expect(once).not.toEqual(source);
      const twice = reversed(id, once);

      expect(twice).toEqual(source);
      expect(JSON.stringify(twice)).toBe(JSON.stringify(source));
    }
  });

  it('works on a plain object as well as through Immer', () => {
    const source = withDetail();

    reverseEdge(source, 'e2');
    expect(source.edges[1]!.from).toEqual({ node: 'c' });
    expect(source.layout.edges['e2']!.waypoints[0]).toEqual({ x: 3, y: 3 });
  });

  it('an edge whose id is a key of Object.prototype is found and turned, with no layout entry made up', () => {
    const source = withDetail();

    source.edges.push({ id: 'toString', type: 'http', from: { node: 'a' }, to: { node: 'b' } });
    const next = reversed('toString', source);

    expect(next.edges[3]).toMatchObject({ from: { node: 'b' }, to: { node: 'a' } });
    expect(Object.hasOwn(next.layout.edges, 'toString')).toBe(false);
  });

  it('rejects a loop: from.node equals to.node, ports do not help', () => {
    const loop = withDetail();

    loop.edges.push({
      id: 'self',
      type: 'http',
      from: { node: 'a', port: 'x' },
      to: { node: 'a', port: 'y' },
    });
    loop.layout.edges['self'] = {
      waypoints: [
        { x: 1, y: 1 },
        { x: 2, y: 2 },
      ],
    };
    expectRejected('loop_edge', (draft) => reverseEdge(draft, 'self'), loop);
  });

  it('rejects an unknown edge and an id that is a node', () => {
    expectRejected('not_found', (draft) => reverseEdge(draft, 'nope'), withDetail());
    expectRejected('not_found', (draft) => reverseEdge(draft, 'a'), withDetail());
    expectRejected('not_found', (draft) => reverseEdge(draft, 'toString'), withDetail());
  });
});

describe('removeEdges', () => {
  it('removes the edges and their layout, nodes stay', () => {
    const next = run((draft) => removeEdges(draft, ['e1', 'e3']));

    expect(next.edges.map((edge) => edge.id)).toEqual(['e2']);
    expect(next.layout.edges).toEqual({ e2: { waypoints: [{ x: 9, y: 9 }] } });
    expect(next.nodes).toEqual(base().nodes);
    expect(next.layout.nodes).toEqual(base().layout.nodes);
  });

  it('is all-or-nothing: the third id is unknown, the first two stay', () => {
    expectRejected('not_found', (draft) => removeEdges(draft, ['e1', 'e2', 'nope']));
    expectRejected('not_found', (draft) => removeEdges(draft, ['e1', 'a']));
  });

  it('an empty list is a no-op; a repeated id counts once', () => {
    expect(run((draft) => removeEdges(draft, []))).toEqual(base());
    expect(run((draft) => removeEdges(draft, ['e1', 'e1'])).edges.map((edge) => edge.id)).toEqual([
      'e2',
      'e3',
    ]);
  });
});
