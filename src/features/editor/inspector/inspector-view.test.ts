import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import { createEditorStore } from '@/editor';
import { createInspectorSnapshot, inspectorView } from './inspector-view';

const schema: SchemaFile = {
  formatVersion: 1,
  id: 's',
  kind: 'system',
  name: 'S',
  nodes: [
    { id: 'a', type: 'service', name: 'A' },
    { id: 'b', type: 'client', name: 'B' },
    { id: 'c', type: 'cache', name: 'C' },
    { id: 'd', type: 'cache', name: 'D' },
  ],
  edges: [
    { id: 'ab', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
    { id: 'cd', type: 'http', from: { node: 'c' }, to: { node: 'd' } },
    { id: 'aa', type: 'http', from: { node: 'a' }, to: { node: 'a' } },
    { id: 'ax', type: 'http', from: { node: 'a' }, to: { node: 'gone' } },
  ],
  layout: { nodes: {}, edges: {} },
};

function selectNode(id: string): EditorSelection {
  return { nodes: [id], edges: [] };
}

function selectEdge(id: string): EditorSelection {
  return { nodes: [], edges: [id] };
}

function nodeIds(view: ReturnType<typeof inspectorView>) {
  return view.schema.nodes.map((node) => node.id);
}

function edgeIds(view: ReturnType<typeof inspectorView>) {
  return view.schema.edges.map((edge) => edge.id);
}

describe('inspectorView: what is in the view', () => {
  it('a node: itself first, its links, and the nodes at the other ends of them', () => {
    const view = inspectorView(schema, selectNode('a'));

    expect(nodeIds(view)).toEqual(['a', 'b']);
    expect(edgeIds(view)).toEqual(['ab', 'aa', 'ax']);
    expect(view.schema.nodes[0]).toBe(schema.nodes[0]);
  });

  it('a link: itself and its two ends', () => {
    const view = inspectorView(schema, selectEdge('ab'));

    expect(nodeIds(view)).toEqual(['a', 'b']);
    expect(edgeIds(view)).toEqual(['ab']);
  });

  it('a link to a node the schema does not have: the end is left out, the panel falls back to the id', () => {
    expect(nodeIds(inspectorView(schema, selectEdge('ax')))).toEqual(['a']);
  });

  it('nothing, several elements and an id the schema does not have: no nodes and no links', () => {
    for (const selection of [
      { nodes: [], edges: [] },
      { nodes: ['a', 'b'], edges: [] },
      { nodes: ['a'], edges: ['cd'] },
      selectNode('zzz'),
      selectEdge('zzz'),
    ]) {
      const view = inspectorView(schema, selection);

      expect(view.schema).toEqual({ nodes: [], edges: [] });
      expect(view.selection).toBe(selection);
    }
  });
});

describe('inspectorView: the same object while nothing shown has changed', () => {
  const before = inspectorView(schema, selectNode('a'));

  it('a layout edit, an edit of a stranger, a new stranger', () => {
    const edits: SchemaFile[] = [
      { ...schema, layout: { nodes: { a: { x: 1, y: 1 } }, edges: {} } },
      {
        ...schema,
        nodes: schema.nodes.map((node) => (node.id === 'c' ? { ...node, name: 'C2' } : node)),
      },
      { ...schema, nodes: [...schema.nodes, { id: 'e', type: 'cache', name: 'E' }] },
      { ...schema, edges: schema.edges.filter((edge) => edge.id !== 'cd') },
    ];

    for (const next of edits) {
      expect(inspectorView(next, selectNode('a'), before)).toBe(before);
    }
  });

  it('a neighbour that changed in a field the panel does not show', () => {
    const next = {
      ...schema,
      nodes: schema.nodes.map((node) =>
        node.id === 'b' ? { ...node, description: 'text' } : node,
      ),
    };

    expect(inspectorView(next, selectNode('a'), before)).toBe(before);
  });

  it('a selection of the same ids in a new object', () => {
    expect(inspectorView(schema, selectNode('a'), before)).toBe(before);
  });
});

describe('inspectorView: a new object when something shown has changed', () => {
  const before = inspectorView(schema, selectNode('a'));

  it('the selected node, its link, the name or the type of its neighbour, a new or a lost link', () => {
    const edits: SchemaFile[] = [
      {
        ...schema,
        nodes: schema.nodes.map((node) => (node.id === 'a' ? { ...node, name: 'A2' } : node)),
      },
      {
        ...schema,
        nodes: schema.nodes.map((node) => (node.id === 'b' ? { ...node, name: 'B2' } : node)),
      },
      {
        ...schema,
        nodes: schema.nodes.map((node) => (node.id === 'b' ? { ...node, type: 'cache' } : node)),
      },
      {
        ...schema,
        edges: schema.edges.map((edge) => (edge.id === 'ab' ? { ...edge, name: 'x' } : edge)),
      },
      {
        ...schema,
        edges: [
          ...schema.edges,
          { id: 'ac', type: 'http', from: { node: 'a' }, to: { node: 'c' } },
        ],
      },
      { ...schema, edges: schema.edges.filter((edge) => edge.id !== 'ab') },
    ];

    for (const next of edits) {
      expect(inspectorView(next, selectNode('a'), before)).not.toBe(before);
    }
  });

  it('another selection', () => {
    const next = inspectorView(schema, selectNode('b'), before);

    expect(next).not.toBe(before);
    expect(next.selection).toEqual(selectNode('b'));
  });
});

describe('createInspectorSnapshot: over a real store', () => {
  it('the same snapshot after a move; a new one after a rename of the selected node and after an undo of it', () => {
    const store = createEditorStore(schema);

    store.getState().select(selectNode('a'));
    const snapshot = createInspectorSnapshot(store);
    const first = snapshot();

    expect(snapshot()).toBe(first);

    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'a', x: 5, y: 5 }] });
    expect(snapshot()).toBe(first);
    store.getState().dispatch({ type: 'updateNode', id: 'c', patch: { name: 'C2' } });
    expect(snapshot()).toBe(first);

    store.getState().dispatch({ type: 'updateNode', id: 'a', patch: { name: 'A2' } });
    const renamed = snapshot();

    expect(renamed).not.toBe(first);
    expect(renamed.schema.nodes[0]?.name).toBe('A2');

    store.getState().undo();
    expect(snapshot().schema.nodes[0]?.name).toBe('A');
  });
});

describe('inspectorView: bends of the selected link', () => {
  const withBends = (id: string, waypoints: { x: number; y: number }[]): SchemaFile => ({
    ...schema,
    layout: { nodes: {}, edges: { [id]: { waypoints } } },
  });

  it('true only for a selected link with a non-empty waypoints', () => {
    expect(inspectorView(withBends('ab', [{ x: 1, y: 2 }]), selectEdge('ab')).schema.hasBends).toBe(
      true,
    );
    expect(inspectorView(withBends('ab', []), selectEdge('ab')).schema.hasBends).toBe(false);
    expect(inspectorView(schema, selectEdge('ab')).schema.hasBends).toBe(false);
    expect(inspectorView(withBends('cd', [{ x: 1, y: 2 }]), selectEdge('ab')).schema.hasBends).toBe(
      false,
    );
    expect(
      inspectorView(withBends('ab', [{ x: 1, y: 2 }]), selectNode('a')).schema.hasBends,
    ).toBeUndefined();
  });

  it('a self-link with bends and without', () => {
    expect(inspectorView(withBends('aa', [{ x: 1, y: 2 }]), selectEdge('aa')).schema.hasBends).toBe(
      true,
    );
    expect(inspectorView(schema, selectEdge('aa')).schema.hasBends).toBe(false);
  });

  it('an id the prototype has is not read as an entry of the layout', () => {
    const odd: SchemaFile = {
      ...schema,
      edges: [{ id: 'constructor', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    };

    expect(inspectorView(odd, selectEdge('constructor')).schema.hasBends).toBe(false);
    const own = {
      ...odd,
      layout: { nodes: {}, edges: { constructor: { waypoints: [{ x: 1, y: 1 }] } } },
    };

    expect(inspectorView(own, selectEdge('constructor')).schema.hasBends).toBe(true);
  });

  it('a new view when the bends appear, the same one when they stay', () => {
    const before = inspectorView(schema, selectEdge('ab'));
    const bent = withBends('ab', [{ x: 1, y: 2 }]);
    const after = inspectorView(bent, selectEdge('ab'), before);

    expect(after).not.toBe(before);
    expect(inspectorView(withBends('ab', [{ x: 9, y: 9 }]), selectEdge('ab'), after)).toBe(after);
  });

  it('over a real store: reset is one step, undo brings the bends back, redo resets again', () => {
    const store = createEditorStore(withBends('ab', [{ x: 1, y: 2 }]));

    store.getState().select(selectEdge('ab'));
    const snapshot = createInspectorSnapshot(store);

    expect(snapshot().schema.hasBends).toBe(true);

    store.getState().dispatch({ type: 'setEdgeWaypoints', id: 'ab', waypoints: [] });
    expect(snapshot().schema.hasBends).toBe(false);
    expect(store.getState().schema.layout.edges.ab).toEqual({ waypoints: [] });

    store.getState().undo();
    expect(snapshot().schema.hasBends).toBe(true);
    expect(store.getState().canUndo).toBe(false);
    store.getState().redo();
    expect(snapshot().schema.hasBends).toBe(false);
  });

  it('a link without bends: a reset makes no step', () => {
    const store = createEditorStore(schema);

    store.getState().select(selectEdge('ab'));
    store.getState().dispatch({ type: 'setEdgeWaypoints', id: 'ab', waypoints: [] });
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('inspectorView: the entry to the contracts (FR-01, FR-03, FR-75)', () => {
  const graph: SchemaFile = {
    ...schema,
    nodes: [
      { id: 'a', type: 'service', name: 'Orders' },
      { id: 'b', type: 'service', name: 'Billing' },
      { id: 'q', type: 'queue', name: 'Kafka' },
    ],
    edges: [
      { id: 'ab', type: 'http', from: { node: 'a' }, to: { node: 'b' }, contractCount: 2 },
      { id: 'aq', type: 'async', from: { node: 'a' }, to: { node: 'q' } },
      { id: 'qb', type: 'async', from: { node: 'q' }, to: { node: 'b' } },
    ],
  };
  const edges = (...ids: string[]): EditorSelection => ({ nodes: [], edges: ids });

  it('nothing selected, or only nodes: no entry', () => {
    expect(inspectorView(graph, { nodes: [], edges: [] }).entry).toEqual({ kind: 'none' });
    expect(inspectorView(graph, selectNode('a')).entry).toEqual({ kind: 'none' });
  });

  it('one edge: the number of the index, no document needed', () => {
    expect(inspectorView(graph, edges('ab')).entry).toEqual({
      kind: 'edge',
      selection: { kind: 'edge', edgeId: 'ab' },
      count: 2,
    });
    expect(inspectorView(graph, edges('aq')).entry).toMatchObject({ kind: 'edge', count: 0 });
  });

  it('two Async edges through one queue: a chain, with the names of the ends and of the queue', () => {
    expect(inspectorView(graph, edges('qb', 'aq')).entry).toEqual({
      kind: 'chain',
      selection: { kind: 'chain', queueId: 'q', edges: ['aq', 'qb'] },
      names: { first: 'Orders', second: 'Billing', queue: 'Kafka' },
    });
  });

  it.each([
    ['two edges that are not a chain', edges('ab', 'aq'), 'notChain'],
    ['three edges', edges('ab', 'aq', 'qb'), 'tooMany'],
    ['a node and an edge', { nodes: ['a'], edges: ['ab'] }, 'mixed'],
  ] satisfies [string, EditorSelection, string][])(
    '%s: the hint of FR-04',
    (_name, selection, reason) => {
      expect(inspectorView(graph, selection).entry).toMatchObject({ kind: 'hint', reason });
    },
  );

  it('an edge that the schema does not hold is no entry', () => {
    expect(inspectorView(graph, edges('zz')).entry).toEqual({ kind: 'none' });
  });

  it('the same entry is the same object while nothing the button shows has changed', () => {
    const before = inspectorView(graph, edges('qb', 'aq'));
    const renamedOther: SchemaFile = {
      ...graph,
      nodes: [...graph.nodes, { id: 'z', type: 'service', name: 'Z' }],
    };

    expect(inspectorView(renamedOther, edges('qb', 'aq'), before)).toBe(before);
    const renamedEnd: SchemaFile = {
      ...graph,
      nodes: graph.nodes.map((node) => (node.id === 'a' ? { ...node, name: 'Orders 2' } : node)),
    };
    const after = inspectorView(renamedEnd, edges('qb', 'aq'), before);

    expect(after.entry).not.toBe(before.entry);
    expect(after.entry).toMatchObject({ names: { first: 'Orders 2' } });
  });

  it('the count of the index changes: a new entry', () => {
    const before = inspectorView(graph, edges('ab'));
    const more: SchemaFile = {
      ...graph,
      edges: graph.edges.map((edge) => (edge.id === 'ab' ? { ...edge, contractCount: 3 } : edge)),
    };
    const after = inspectorView(more, edges('ab'), before);

    expect(after.entry).toMatchObject({ count: 3 });
    expect(after).not.toBe(before);
  });
});
