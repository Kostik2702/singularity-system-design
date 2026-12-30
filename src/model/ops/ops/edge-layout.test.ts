import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { parseSchemaFile } from '@/model/schema/parse';
import { addEdge, moveNodes, removeEdges, removeNodes, setEdgeWaypoints } from '@/model/ops/index';
import { base, expectRejected, run } from './testing/base-graph';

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

describe('layout.edges stays consistent', () => {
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

    // `e1` (a-b) and `e3` (a-c) go, `e2` (b-c) stays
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
    // `e1` is a-b (both moved), `e2` is b-c (only `b` moved)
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
