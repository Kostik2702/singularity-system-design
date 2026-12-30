import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import { parseSchemaFile } from '@/model/schema/parse';
import {
  ModelError,
  addEdge,
  addNode,
  moveNodes,
  removeEdges,
  removeNodes,
  renameSchema,
  updateEdge,
  updateNode,
} from '@/model/ops/index';
import { base, type Op, expectRejected, run } from './testing/base-graph';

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
    // An invalid name blocks the valid fields of the same patch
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
    // `e1` (a-b) and `e2` (b-c) are gone, `e3` (a-c) stays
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
