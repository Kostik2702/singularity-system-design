import { produce } from 'immer';
import { afterEach, describe, expect, it } from 'vitest';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { abcSchema } from '@/model/fixtures';
import { parseSchemaFile } from '@/model/schema/parse';
import {
  ModelError,
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  reverseEdge,
  setEdgeWaypoints,
  updateEdge,
  updateNode,
} from './index';

function base(): SchemaFile {
  const schema = abcSchema();

  schema.extra = 'schema-extra';
  schema.nodes[0]!.futureNode = 1;
  schema.edges[0]!.futureEdge = true;

  return schema;
}

type Op = (draft: SchemaFile) => void;

/** Runs the op on a plain object: it must throw ModelError with `code` and leave the object deep-equal to its copy. */
function expectRejected(code: ModelOpErrorCode, op: Op, source: SchemaFile = base()) {
  const before = structuredClone(source);
  let caught: unknown;

  try {
    op(source);
  } catch (failure) {
    caught = failure;
  }

  expect(caught).toBeInstanceOf(ModelError);
  expect((caught as ModelError).code).toBe(code);
  expect(source).toEqual(before);
  // the same through Immer: the base is not touched either
  const snapshot = structuredClone(source);

  expect(() => produce(source, op)).toThrow(ModelError);
  expect(source).toEqual(snapshot);
}

function run(op: Op): SchemaFile {
  return produce(base(), op);
}

describe('addNode', () => {
  it('adds the node with a trimmed name and a layout position', () => {
    const next = run((draft) =>
      addNode(draft, { id: 'n', type: 'cache', name: '  Redis  ', position: { x: 10, y: 20 } }),
    );

    expect(next.nodes).toHaveLength(4);
    expect(next.nodes[3]).toEqual({ id: 'n', type: 'cache', name: 'Redis' });
    expect(next.layout.nodes['n']).toEqual({ x: 10, y: 20 });
  });

  it('rejects an empty name', () => {
    for (const name of ['', '   ', '\t\n']) {
      expectRejected('empty_name', (draft) =>
        addNode(draft, { id: 'n', type: 't', name, position: { x: 0, y: 0 } }),
      );
    }
  });

  it('rejects an id taken by a node or by an edge', () => {
    expectRejected('duplicate_id', (draft) =>
      addNode(draft, { id: 'a', type: 't', name: 'X', position: { x: 0, y: 0 } }),
    );
    expectRejected('duplicate_id', (draft) =>
      addNode(draft, { id: 'e1', type: 't', name: 'X', position: { x: 0, y: 0 } }),
    );
  });
});

describe('addNode: invalid input', () => {
  const add =
    (id: string, x: number, y: number): Op =>
    (draft) =>
      addNode(draft, { id, type: 't', name: 'X', position: { x, y } });

  it('rejects a coordinate that is not a finite number', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expectRejected('invalid_position', add('n', bad, 0));
      expectRejected('invalid_position', add('n', 0, bad));
    }
  });

  it('rejects an empty id and the reserved id', () => {
    expectRejected('invalid_id', add('', 0, 0));

    for (const id of ['__proto__', 'constructor', 'prototype']) {
      expectRejected('invalid_id', add(id, 0, 0));
    }

    expect(() => run(add('toString', 0, 0))).not.toThrow();
  });

  it('checks the id first, then the position, then duplicate_id and the name', () => {
    expectRejected('invalid_id', add('', NaN, 0));
    expectRejected('invalid_position', add('a', NaN, 0));
    expectRejected('invalid_position', (draft) =>
      addNode(draft, { id: 'n', type: 't', name: ' ', position: { x: NaN, y: 0 } }),
    );
  });
});

describe('updateNode', () => {
  it('changes name (trimmed), type, description and props', () => {
    const next = run((draft) =>
      updateNode(draft, 'a', {
        name: ' New ',
        type: 'mobile',
        description: ' text ',
        props: { k: 1 },
      }),
    );

    expect(next.nodes[0]).toEqual({
      id: 'a',
      type: 'mobile',
      name: 'New',
      futureNode: 1,
      description: 'text',
      props: { k: 1 },
    });
  });

  it('leaves absent keys alone and an empty patch is a no-op', () => {
    const next = run((draft) => updateNode(draft, 'b', { name: 'B2' }));

    expect(next.nodes[1]).toEqual({
      id: 'b',
      type: 'service',
      name: 'B2',
      description: 'desc',
      props: { tech: 'Go' },
    });
    expect(run((draft) => updateNode(draft, 'b', {}))).toEqual(base());
  });

  it('removes the description key when it is empty after trim', () => {
    const next = run((draft) => updateNode(draft, 'b', { description: '  ' }));

    expect(next.nodes[1]).toEqual({ id: 'b', type: 'service', name: 'B', props: { tech: 'Go' } });
    expect('description' in (next.nodes[1] ?? {})).toBe(false);
  });

  it('keeps the order of existing keys', () => {
    const next = run((draft) =>
      updateNode(draft, 'b', { props: { z: 1 }, description: 'x', name: 'Q' }),
    );

    expect(Object.keys(next.nodes[1] ?? {})).toEqual([
      'id',
      'type',
      'name',
      'description',
      'props',
    ]);
  });

  it('keeps unknown keys of the node', () => {
    const next = run((draft) =>
      updateNode(draft, 'a', { name: 'Renamed', type: 'x', description: 'd' }),
    );

    expect(next.nodes[0]?.['futureNode']).toBe(1);
  });

  it('rejects an empty name', () => {
    expectRejected('empty_name', (draft) => updateNode(draft, 'a', { name: ' ' }));
    // an invalid name blocks the valid fields of the same patch
    expectRejected('empty_name', (draft) =>
      updateNode(draft, 'a', { type: 'z', name: '', description: 'q' }),
    );
  });

  it('rejects an unknown node', () => {
    expectRejected('not_found', (draft) => updateNode(draft, 'nope', { name: 'X' }));
    expectRejected('not_found', (draft) => updateNode(draft, 'e1', { name: 'X' }));
  });
});

describe('moveNodes', () => {
  it('moves several nodes and touches nothing else', () => {
    const next = run((draft) =>
      moveNodes(draft, [
        { id: 'a', x: 100, y: 200 },
        { id: 'c', x: -5, y: 0.5 },
      ]),
    );

    expect(next.layout.nodes).toEqual({
      a: { x: 100, y: 200 },
      b: { x: 3, y: 4 },
      c: { x: -5, y: 0.5 },
    });
    expect(next.nodes).toEqual(base().nodes);
  });

  it('creates a layout entry for a node that had none', () => {
    const source = base();

    delete source.layout.nodes['a'];
    const next = produce(source, (draft) => moveNodes(draft, [{ id: 'a', x: 7, y: 8 }]));

    expect(next.layout.nodes['a']).toEqual({ x: 7, y: 8 });
  });

  it('keeps unknown keys of a layout position', () => {
    const source = base();

    source.layout.nodes['a'] = { x: 1, y: 2, pinned: true };
    const next = produce(source, (draft) => moveNodes(draft, [{ id: 'a', x: 7, y: 8 }]));

    expect(next.layout.nodes['a']).toEqual({ x: 7, y: 8, pinned: true });
  });

  it('is all-or-nothing: the third id is unknown, the first two are not moved', () => {
    expectRejected('not_found', (draft) =>
      moveNodes(draft, [
        { id: 'a', x: 100, y: 100 },
        { id: 'b', x: 200, y: 200 },
        { id: 'nope', x: 300, y: 300 },
      ]),
    );
  });

  it('an empty list is a no-op; a repeated id is allowed and the last position wins', () => {
    expect(run((draft) => moveNodes(draft, []))).toEqual(base());
    const next = run((draft) =>
      moveNodes(draft, [
        { id: 'a', x: 1, y: 1 },
        { id: 'a', x: 2, y: 2 },
      ]),
    );

    expect(next.layout.nodes['a']).toEqual({ x: 2, y: 2 });
  });
});

describe('moveNodes: invalid position', () => {
  it('rejects a coordinate that is not a finite number', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expectRejected('invalid_position', (draft) => moveNodes(draft, [{ id: 'a', x: bad, y: 0 }]));
      expectRejected('invalid_position', (draft) => moveNodes(draft, [{ id: 'a', x: 0, y: bad }]));
    }
  });

  it('is all-or-nothing: the third move is bad, the first two are not applied', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expectRejected('invalid_position', (draft) =>
        moveNodes(draft, [
          { id: 'a', x: 100, y: 100 },
          { id: 'b', x: 200, y: 200 },
          { id: 'c', x: bad, y: 300 },
        ]),
      );
      expectRejected('invalid_position', (draft) =>
        moveNodes(draft, [
          { id: 'a', x: 100, y: 100 },
          { id: 'b', x: 200, y: 200 },
          { id: 'c', x: 300, y: bad },
        ]),
      );
    }
  });

  it('the first failing move in list order decides the error', () => {
    expectRejected('invalid_position', (draft) =>
      moveNodes(draft, [
        { id: 'a', x: NaN, y: 0 },
        { id: 'nope', x: 0, y: 0 },
      ]),
    );
    expectRejected('not_found', (draft) =>
      moveNodes(draft, [
        { id: 'nope', x: 0, y: 0 },
        { id: 'a', x: NaN, y: 0 },
      ]),
    );
  });
});

describe('moveNodes: not found', () => {
  it('names the first unknown id, whatever follows it', () => {
    const error = (() => {
      try {
        produce(base(), (draft) =>
          moveNodes(draft, [
            { id: 'a', x: 1, y: 1 },
            { id: 'nope1', x: 0, y: 0 },
            { id: 'nope2', x: NaN, y: 0 },
          ]),
        );
      } catch (failure) {
        return failure;
      }
    })();

    expect(error).toBeInstanceOf(ModelError);
    expect((error as ModelError).code).toBe('not_found');
    expect((error as ModelError).message).toContain('nope1');
  });

  it('within one move an unknown id wins over a bad position: not_found, not invalid_position', () => {
    expectRejected('not_found', (draft) => moveNodes(draft, [{ id: 'nope', x: NaN, y: 0 }]));
    expectRejected('not_found', (draft) => moveNodes(draft, [{ id: 'nope', x: 0, y: Infinity }]));
  });

  it('a layout entry without a node is not a node', () => {
    const source = base();

    source.layout.nodes['ghost'] = { x: 0, y: 0 };
    expect(() =>
      produce(source, (draft) => moveNodes(draft, [{ id: 'ghost', x: 1, y: 1 }])),
    ).toThrow(ModelError);
  });

  it('a repeated id: the last position wins, and the bad one in the middle still decides', () => {
    const next = produce(base(), (draft) =>
      moveNodes(draft, [
        { id: 'a', x: 1, y: 1 },
        { id: 'b', x: 2, y: 2 },
        { id: 'a', x: 3, y: 3 },
      ]),
    );

    expect(next.layout.nodes['a']).toEqual({ x: 3, y: 3 });
    expectRejected('invalid_position', (draft) =>
      moveNodes(draft, [
        { id: 'a', x: 1, y: 1 },
        { id: 'a', x: Infinity, y: 1 },
        { id: 'nope', x: 0, y: 0 },
      ]),
    );
  });
});

describe('removeNodes', () => {
  it('removes the nodes, their edges and their layout, and leaves the rest alone', () => {
    const next = run((draft) => removeNodes(draft, ['b']));

    expect(next.nodes).toEqual([
      { id: 'a', type: 'client', name: 'A', futureNode: 1 },
      { id: 'c', type: 'db', name: 'C' },
    ]);
    // e1 (a-b) and e2 (b-c) are gone, e3 (a-c) stays
    expect(next.edges).toEqual([
      { id: 'e3', type: 'http', from: { node: 'a' }, to: { node: 'c' } },
    ]);
    expect(next.layout).toEqual({
      nodes: { a: { x: 1, y: 2 }, c: { x: 5, y: 6 } },
      edges: { e3: { waypoints: [] } },
    });
  });

  it('removes several nodes at once', () => {
    const next = run((draft) => removeNodes(draft, ['a', 'c']));

    expect(next.nodes).toEqual([
      { id: 'b', type: 'service', name: 'B', description: 'desc', props: { tech: 'Go' } },
    ]);
    expect(next.edges).toEqual([]);
    expect(next.layout).toEqual({ nodes: { b: { x: 3, y: 4 } }, edges: {} });
  });

  it('is all-or-nothing: the third id is unknown, the first two stay', () => {
    expectRejected('not_found', (draft) => removeNodes(draft, ['a', 'b', 'nope']));
    expectRejected('not_found', (draft) => removeNodes(draft, ['a', 'e1']));
  });

  it('an empty list is a no-op; a repeated id counts once', () => {
    expect(run((draft) => removeNodes(draft, []))).toEqual(base());
    expect(run((draft) => removeNodes(draft, ['b', 'b']))).toEqual(
      run((draft) => removeNodes(draft, ['b'])),
    );
  });
});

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
  /** e1 a→b with ports, a name, an index and unknown keys; e2 b→c with three bends; e3 a→c without an entry in the layout. */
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
    const { from: f0, to: t0, ...rest0 } = source.edges[0]!;

    expect({ from, to }).toEqual({ from: t0, to: f0 });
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

describe('renameSchema', () => {
  it('stores the trimmed name and keeps the other keys', () => {
    const next = run((draft) => renameSchema(draft, '  Renamed  '));

    expect(next.name).toBe('Renamed');
    expect(next['extra']).toBe('schema-extra');
  });

  it('rejects an empty name', () => {
    expectRejected('empty_name', (draft) => renameSchema(draft, ''));
    expectRejected('empty_name', (draft) => renameSchema(draft, '  \t '));
  });
});

describe('through Immer', () => {
  it('does not mutate the base and shares untouched parts', () => {
    const source = base();
    const frozen = structuredClone(source);
    const next = produce(source, (draft) => updateNode(draft, 'a', { name: 'Z' }));

    expect(source).toEqual(frozen);
    expect(next).not.toBe(source);
    expect(next.nodes[1]).toBe(source.nodes[1]);
    expect(next.layout).toBe(source.layout);
  });

  it('a chain of operations gives a file that parses without errors and warnings', () => {
    const next = produce(base(), (draft) => {
      addNode(draft, { id: 'n1', type: 'cache', name: ' Redis ', position: { x: 10, y: 10 } });
      addEdge(draft, { id: 'e9', type: 'http', from: 'a', to: 'n1' });
      addEdge(draft, { id: 'e10', type: 'http', from: 'a', to: 'n1' });
      updateNode(draft, 'n1', { description: 'cache', props: { ttl: 5 } });
      updateEdge(draft, 'e9', { name: 'reads' });
      moveNodes(draft, [{ id: 'n1', x: 50, y: 60 }]);
      removeEdges(draft, ['e10']);
      removeNodes(draft, ['b']);
      renameSchema(draft, 'Final');
    });
    const result = parseSchemaFile(next);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.warnings).toEqual([]);
    expect(result.data.nodes.map((node) => node.id)).toEqual(['a', 'c', 'n1']);
    expect(result.data.edges.map((edge) => edge.id)).toEqual(['e3', 'e9']);
    expect(result.data.layout.nodes['n1']).toEqual({ x: 50, y: 60 });
    expect(result.data.layout.edges).toEqual({ e3: { waypoints: [] }, e9: { waypoints: [] } });
  });

  it('a long chain of all eight operations gives a file that parseSchemaFile accepts as is', () => {
    const next = produce(base(), (draft) => {
      addNode(draft, { id: 'n1', type: 'cache', name: 'Redis', position: { x: 10.5, y: -10 } });
      addNode(draft, { id: 'n2', type: 'queue', name: ' Kafka ', position: { x: 0, y: 0 } });
      addNode(draft, { id: 'n3', type: 'db', name: 'PG', position: { x: 1e6, y: -1e6 } });
      addEdge(draft, { id: 'x1', type: 'http', from: 'a', to: 'n1' });
      addEdge(draft, { id: 'x2', type: 'http', from: 'n1', to: 'n2' });
      addEdge(draft, { id: 'x3', type: 'http', from: 'n2', to: 'n3' });
      updateNode(draft, 'n1', { name: 'Redis 2', description: 'cache', props: { ttl: 5 } });
      updateNode(draft, 'n3', { type: 'storage' });
      updateEdge(draft, 'x1', { name: 'reads', props: { qos: 1 } });
      updateEdge(draft, 'x2', { description: 'async' });
      moveNodes(draft, [
        { id: 'n1', x: 50, y: 60 },
        { id: 'n2', x: -70, y: 0.25 },
        { id: 'a', x: 0, y: 0 },
      ]);
      removeEdges(draft, ['x3', 'e2']);
      removeNodes(draft, ['n3', 'b']);
      renameSchema(draft, ' Final ');
    });
    const result = parseSchemaFile(next);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.warnings).toEqual([]);
    expect(result.data).toEqual(next);
  });

  it('a failure in the middle of a recipe rejects the whole produce', () => {
    const source = base();

    expect(() =>
      produce(source, (draft) => {
        renameSchema(draft, 'Ok');
        renameSchema(draft, ' ');
      }),
    ).toThrow(ModelError);
    expect(source.name).toBe('Overview');
  });
});

describe('setEdgeWaypoints', () => {
  const points = [
    { x: 10, y: 20 },
    { x: -5, y: 0.5 },
  ];

  it('sets waypoints on an edge without any and touches nothing else', () => {
    const next = run((draft) => setEdgeWaypoints(draft, 'e1', points));

    expect(next.layout.edges['e1']).toEqual({ waypoints: points });
    const expected = base();

    expected.layout.edges['e1'] = { waypoints: points };
    expect(next).toEqual(expected);
    expect(next.nodes).toEqual(base().nodes);
    expect(next.edges).toEqual(base().edges);
  });

  it('replaces existing waypoints', () => {
    const next = run((draft) => setEdgeWaypoints(draft, 'e2', points));

    expect(next.layout.edges['e2']).toEqual({ waypoints: points });
  });

  it('creates the entry when the edge has none', () => {
    const source = base();

    delete source.layout.edges['e1'];
    const next = produce(source, (draft) => setEdgeWaypoints(draft, 'e1', points));

    expect(next.layout.edges['e1']).toEqual({ waypoints: points });
  });

  it('keeps unknown keys of the entry when setting', () => {
    const source = base();

    source.layout.edges['e2'] = { waypoints: [{ x: 1, y: 1 }], style: 'dashed' };
    const next = produce(source, (draft) => setEdgeWaypoints(draft, 'e2', points));

    expect(next.layout.edges['e2']).toEqual({ waypoints: points, style: 'dashed' });
  });

  it('an empty list keeps an entry that has only waypoints, as { waypoints: [] }', () => {
    const next = run((draft) => setEdgeWaypoints(draft, 'e2', []));

    expect(next.layout.edges['e2']).toEqual({ waypoints: [] });
    expect(Object.keys(next.layout.edges).sort()).toEqual(['e1', 'e2', 'e3']);
  });

  it('an empty list keeps unknown keys and writes waypoints: []', () => {
    const source = base();

    source.layout.edges['e2'] = { waypoints: [{ x: 1, y: 1 }], style: 'dashed' };
    const next = produce(source, (draft) => setEdgeWaypoints(draft, 'e2', []));

    expect(next.layout.edges['e2']).toEqual({ waypoints: [], style: 'dashed' });
  });

  it('an empty list with no entry creates nothing', () => {
    const source = base();

    delete source.layout.edges['e1'];
    const next = produce(source, (draft) => setEdgeWaypoints(draft, 'e1', []));

    expect(next).toEqual(source);
    expect('e1' in next.layout.edges).toBe(false);
  });

  it('set then clear on an edge made by addEdge returns a draft equal to the original', () => {
    const source = produce(base(), (draft) =>
      addEdge(draft, { id: 'e4', type: 'http', from: 'a', to: 'b' }),
    );

    expect(source.layout.edges['e4']).toEqual({ waypoints: [] });
    const set = produce(source, (draft) => setEdgeWaypoints(draft, 'e4', points));
    const cleared = produce(set, (draft) => setEdgeWaypoints(draft, 'e4', []));

    expect(cleared).toEqual(source);
  });

  it('copies the points: no aliasing of the caller objects, no extra keys', () => {
    const input = [{ x: 1, y: 2, extra: 'no' }];
    const next = run((draft) => setEdgeWaypoints(draft, 'e1', input));
    const stored = next.layout.edges['e1']?.waypoints ?? [];

    expect(stored).toEqual([{ x: 1, y: 2 }]);
    expect(stored[0]).not.toBe(input[0]);
    expect(Object.keys(stored[0] ?? {})).toEqual(['x', 'y']);
    input[0]!.x = 99;
    expect(stored[0]).toEqual({ x: 1, y: 2 });
  });

  it('rejects an unknown edge, including a node id', () => {
    expectRejected('not_found', (draft) => setEdgeWaypoints(draft, 'nope', points));
    expectRejected('not_found', (draft) => setEdgeWaypoints(draft, 'a', points));
    expectRejected('not_found', (draft) => setEdgeWaypoints(draft, 'nope', []));
  });

  it('rejects NaN and infinite coordinates', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expectRejected('invalid_position', (draft) =>
        setEdgeWaypoints(draft, 'e1', [{ x: bad, y: 0 }]),
      );
      expectRejected('invalid_position', (draft) =>
        setEdgeWaypoints(draft, 'e1', [{ x: 0, y: bad }]),
      );
    }
  });

  it('rejects a string instead of a number', () => {
    const bad = [{ x: '1', y: 2 }] as unknown as { x: number; y: number }[];
    const bad2 = [{ x: 1, y: '2' }] as unknown as { x: number; y: number }[];

    expectRejected('invalid_position', (draft) => setEdgeWaypoints(draft, 'e1', bad));
    expectRejected('invalid_position', (draft) => setEdgeWaypoints(draft, 'e2', bad2));
  });

  it('rejects a missing coordinate and a null point', () => {
    const noY = [{ x: 1 }] as unknown as { x: number; y: number }[];
    const noX = [{ y: 1 }] as unknown as { x: number; y: number }[];
    const nul = [null] as unknown as { x: number; y: number }[];

    expectRejected('invalid_position', (draft) => setEdgeWaypoints(draft, 'e1', noY));
    expectRejected('invalid_position', (draft) => setEdgeWaypoints(draft, 'e1', noX));
    expectRejected('invalid_position', (draft) => setEdgeWaypoints(draft, 'e1', nul));
  });

  it('is all-or-nothing: a bad second point leaves existing waypoints and the entry intact', () => {
    expectRejected('invalid_position', (draft) =>
      setEdgeWaypoints(draft, 'e2', [
        { x: 1, y: 1 },
        { x: NaN, y: 2 },
      ]),
    );
    expectRejected('invalid_position', (draft) =>
      setEdgeWaypoints(draft, 'e1', [
        { x: 1, y: 1 },
        { x: 2, y: Infinity },
      ]),
    );
  });

  it('an unknown edge wins over a bad point', () => {
    expectRejected('not_found', (draft) => setEdgeWaypoints(draft, 'nope', [{ x: NaN, y: 0 }]));
  });
});

describe('layout.edges stays consistent (SSD-173)', () => {
  const withBends = (): SchemaFile => {
    const source = base();

    source.layout.edges['e1'] = {
      waypoints: [
        { x: 10, y: 20, pinned: true },
        { x: 30, y: 40 },
      ],
      style: 'dashed',
    };
    source.layout.edges['e2'] = { waypoints: [{ x: 9, y: 9 }], futureKey: { a: 1 } };

    return source;
  };

  it('removeEdges drops the entry with bends and unknown keys, neighbours are untouched', () => {
    const source = withBends();
    const next = produce(source, (draft) => removeEdges(draft, ['e1']));

    expect(next.layout.edges).toEqual({
      e2: { waypoints: [{ x: 9, y: 9 }], futureKey: { a: 1 } },
      e3: { waypoints: [] },
    });
    expect('e1' in next.layout.edges).toBe(false);
    expect(next.layout.edges['e2']).toBe(source.layout.edges['e2']);
  });

  it('removeNodes drops the entries of every edge of the node, neighbours are untouched', () => {
    const source = withBends();
    const next = produce(source, (draft) => removeNodes(draft, ['a']));

    // e1 (a-b) and e3 (a-c) go, e2 (b-c) stays
    expect(next.layout.edges).toEqual({ e2: { waypoints: [{ x: 9, y: 9 }], futureKey: { a: 1 } } });
    expect(next.layout.edges['e2']).toBe(source.layout.edges['e2']);
    expect(
      Object.keys(next.layout.edges).every((key) => next.edges.some((edge) => edge.id === key)),
    ).toBe(true);
  });

  it('removing a node with no edges leaves layout.edges as it was', () => {
    const source = withBends();

    source.nodes.push({ id: 'lonely', type: 'db', name: 'L' });
    const next = produce(source, (draft) => removeNodes(draft, ['lonely']));

    expect(next.layout.edges).toEqual(source.layout.edges);
  });

  it('a rejected removal leaves the bends in place', () => {
    expectRejected('not_found', (draft) => removeEdges(draft, ['e1', 'nope']), withBends());
    expectRejected('not_found', (draft) => removeNodes(draft, ['a', 'nope']), withBends());
  });

  it('moveNodes does not touch layout.edges: both ends moved, and one end moved', () => {
    const source = withBends();
    const before = structuredClone(source.layout.edges);
    const edgesRef = source.layout.edges;
    const waypointsRef = source.layout.edges['e1']?.waypoints;
    // e1 is a-b (both moved), e2 is b-c (only b moved)
    const next = produce(source, (draft) =>
      moveNodes(draft, [
        { id: 'a', x: 100, y: 100 },
        { id: 'b', x: 200, y: 200 },
      ]),
    );

    expect(next.layout.nodes['a']).toEqual({ x: 100, y: 100 });
    expect(next.layout.edges).toEqual(before);
    expect(next.layout.edges).toBe(edgesRef);
    expect(next.layout.edges['e1']?.waypoints).toBe(waypointsRef);
  });

  it('negative: moving a node that does not exist changes nothing, bends included', () => {
    expectRejected(
      'not_found',
      (draft) => moveNodes(draft, [{ id: 'nope', x: 1, y: 1 }]),
      withBends(),
    );
  });

  it('a file with orphan layout.edges entries opens: the orphans are dropped with orphan_layout', () => {
    const source = withBends();

    source.layout.edges['ghost'] = { waypoints: [{ x: 1, y: 1 }] };
    const result = parseSchemaFile(structuredClone(source));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(Object.keys(result.data.layout.edges).sort()).toEqual(['e1', 'e2', 'e3']);
    expect(result.data.layout.edges['e1']).toEqual(source.layout.edges['e1']);
    expect(result.warnings.map((issue) => [issue.code, issue.path])).toEqual([
      ['orphan_layout', 'layout.edges.ghost'],
    ]);
  });

  it('negative: a file without orphans loads with no warnings', () => {
    const result = parseSchemaFile(structuredClone(withBends()));

    expect(result.ok && result.warnings).toEqual([]);
  });

  it('negative: an edge that points to a missing node is an error, not an orphan', () => {
    const source = base();

    source.edges[0]!.to = { node: 'nope' };
    expect(parseSchemaFile(structuredClone(source)).ok).toBe(false);
  });
});

describe('ids that are Object.prototype keys (SSD-187)', () => {
  const polluters = ['waypoints', 'x', 'y'] as const;
  const clean = () => {
    for (const target of [Object, Object.prototype] as object[]) {
      for (const key of polluters) {
        delete (target as Record<string, unknown>)[key];
      }
    }
  };

  // a red run must not infect the other tests
  afterEach(clean);

  function expectNoPollution() {
    for (const target of [Object, Object.prototype]) {
      for (const key of polluters) {
        expect(Object.hasOwn(target, key)).toBe(false);
      }
    }

    expect(({} as Record<string, unknown>)['waypoints']).toBeUndefined();
  }

  const withNode = (id: string): SchemaFile => {
    const schema = base();

    schema.nodes.push({ id, type: 'db', name: 'Proto' });

    return schema;
  };

  const withEdge = (id: string): SchemaFile => {
    const schema = base();

    schema.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: 'b' } });

    return schema;
  };

  const points = [{ x: 7, y: 8 }];

  // "constructor" and "prototype" are reserved ids (SSD-190): see ops.prototype-keys.test.ts.
  for (const id of ['toString']) {
    describe(`id "${id}"`, () => {
      it('addNode writes an own layout entry', () => {
        const next = run((draft) =>
          addNode(draft, { id, type: 'db', name: 'P', position: { x: 1, y: 2 } }),
        );

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(true);
        expect(next.layout.nodes[id]).toEqual({ x: 1, y: 2 });
        expectNoPollution();
      });

      it('addEdge writes an own layout entry', () => {
        const next = run((draft) => addEdge(draft, { id, type: 'http', from: 'a', to: 'b' }));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(true);
        expect(next.layout.edges[id]).toEqual({ waypoints: [] });
        expectNoPollution();
      });

      it('moveNodes creates the own entry when the node has none', () => {
        const next = produce(withNode(id), (draft) => moveNodes(draft, [{ id, x: 11, y: 12 }]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(true);
        expect(next.layout.nodes[id]).toEqual({ x: 11, y: 12 });
        expectNoPollution();
      });

      it('moveNodes updates an existing own entry', () => {
        const source = withNode(id);

        source.layout.nodes[id] = { x: 1, y: 1 };
        const next = produce(source, (draft) => moveNodes(draft, [{ id, x: 11, y: 12 }]));

        expect(next.layout.nodes[id]).toEqual({ x: 11, y: 12 });
        expectNoPollution();
      });

      it('moveNodes: an ordinary id still moves and the other entries stay', () => {
        const next = produce(withNode(id), (draft) =>
          moveNodes(draft, [{ id: 'a', x: 50, y: 60 }]),
        );

        expect(next.layout.nodes['a']).toEqual({ x: 50, y: 60 });
        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expectNoPollution();
      });

      it('setEdgeWaypoints with no entry creates an own entry', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, id, points));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(true);
        expect(next.layout.edges[id]).toEqual({ waypoints: points });
        expectNoPollution();
      });

      it('setEdgeWaypoints replaces waypoints of an existing own entry and keeps its extra keys', () => {
        const source = withEdge(id);

        source.layout.edges[id] = { waypoints: [{ x: 1, y: 1 }], extra: 1 } as never;
        const next = produce(source, (draft) => setEdgeWaypoints(draft, id, points));

        expect(next.layout.edges[id]).toEqual({ waypoints: points, extra: 1 });
        expectNoPollution();
      });

      it('setEdgeWaypoints with an empty list and no entry creates nothing', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, id, []));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expectNoPollution();
      });

      it('setEdgeWaypoints on an ordinary edge does not touch the id entry', () => {
        const next = produce(withEdge(id), (draft) => setEdgeWaypoints(draft, 'e1', points));

        expect(next.layout.edges['e1']).toEqual({ waypoints: points });
        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expectNoPollution();
      });

      it('removeNodes drops the own entry and the attached edge entry', () => {
        const source = withNode(id);

        source.layout.nodes[id] = { x: 1, y: 1 };
        source.edges.push({ id: 'ep', type: 'http', from: { node: id }, to: { node: 'a' } });
        source.layout.edges['ep'] = { waypoints: [] };
        const next = produce(source, (draft) => removeNodes(draft, [id]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(Object.hasOwn(next.layout.edges, 'ep')).toBe(false);
        expect(next.nodes.map((node) => node.id)).toEqual(['a', 'b', 'c']);
        expectNoPollution();
      });

      it('removeNodes of an ordinary node leaves no trace of the id and does not touch Object', () => {
        const next = run((draft) => removeNodes(draft, ['a']));

        expect(Object.hasOwn(next.layout.nodes, 'a')).toBe(false);
        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(typeof Object.prototype[id as 'toString']).toBe('function');
        expectNoPollution();
      });

      it('removeNodes of a node with no layout entry does not delete the inherited member', () => {
        const next = produce(withNode(id), (draft) => removeNodes(draft, [id]));

        expect(Object.hasOwn(next.layout.nodes, id)).toBe(false);
        expect(typeof ({} as Record<string, unknown>)[id]).toBe('function');
        expectNoPollution();
      });

      it('removeEdges drops the own entry', () => {
        const source = withEdge(id);

        source.layout.edges[id] = { waypoints: points };
        const next = produce(source, (draft) => removeEdges(draft, [id]));

        expect(Object.hasOwn(next.layout.edges, id)).toBe(false);
        expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3']);
        expectNoPollution();
      });

      it('removeEdges of an edge with no layout entry does not delete the inherited member', () => {
        const next = produce(withEdge(id), (draft) => removeEdges(draft, [id]));

        expect(next.edges.map((edge) => edge.id)).toEqual(['e1', 'e2', 'e3']);
        expect(typeof ({} as Record<string, unknown>)[id]).toBe('function');
        expectNoPollution();
      });
    });
  }

  it('node id "__proto__" given straight to moveNodes: Immer refuses, nothing reaches Object.prototype', () => {
    expect(() =>
      produce(withNode('__proto__'), (draft) =>
        moveNodes(draft, [{ id: '__proto__', x: 1, y: 2 }]),
      ),
    ).toThrow(/setPrototypeOf/);
    expectNoPollution();
  });

  it('node id "__proto__" on a plain object: only the layout map prototype changes, not Object.prototype', () => {
    const source = withNode('__proto__');

    moveNodes(source, [{ id: '__proto__', x: 1, y: 2 }]);
    expect(Object.getPrototypeOf(source.layout.nodes)).not.toBe(Object.prototype);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
    expectNoPollution();
  });
});
