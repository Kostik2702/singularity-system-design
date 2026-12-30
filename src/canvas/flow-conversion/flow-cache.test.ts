import { describe, expect, it } from 'vitest';
import type { SchemaFlowEdge } from '@/common/types/canvas/flow-conversion/flow-edges';
import type { SchemaFlowNode } from '@/common/types/canvas/flow-conversion/flow-nodes';
import type { Point } from '@/common/types/canvas/point';
import type { EditorStore } from '@/common/types/editor/store';
import { createEditorStore } from '@/editor';
import { bigSchema } from '@/canvas/testing/fixtures';
import { EDGE_RAISE, labelLayer } from '@/canvas/edge/edge-style';
import { createFlowEdges } from './flow-edges';
import { createFlowNodes } from './flow-nodes';

const NODES = 500;
const EDGES = 700;

const NOT_DRAGGED = new Map<string, Point>();

/** The converters as the sheet runs them: on what the editor holds now, for the selection it holds. */
function sheet(store: EditorStore) {
  const flowNodes = createFlowNodes();
  const flowEdges = createFlowEdges();

  return {
    nodes: (dragged: ReadonlyMap<string, Point> = NOT_DRAGGED) => {
      const { schema, selection } = store.getState();

      return flowNodes(schema, new Set(selection.nodes), { dragged });
    },
    edges: (dragged: ReadonlyMap<string, Point> = NOT_DRAGGED) => {
      const { schema, selection } = store.getState();

      return flowEdges(schema, new Set(selection.edges), dragged);
    },
  };
}

/** The layer of names for what the editor holds now: it is not in the edges, the sheet works it out. */
function layerNow(store: EditorStore): number {
  const { schema, selection } = store.getState();

  return labelLayer(schema, new Set(selection.edges), new Set(selection.nodes));
}

function bigStore() {
  return createEditorStore(bigSchema(NODES, EDGES));
}

/** Ids whose object is not the same one in both lists (lists of the same ids in the same order). */
function changed<Item extends { id: string }>(
  before: readonly Item[],
  after: readonly Item[],
): string[] {
  expect(after.map((item) => item.id)).toEqual(before.map((item) => item.id));

  return after.filter((item, i) => item !== before[i]).map((item) => item.id);
}

function touching(flows: readonly SchemaFlowEdge[], id: string) {
  return flows.filter((edge) => edge.source === id || edge.target === id).map((edge) => edge.id);
}

describe('the converters reuse what did not change (500 nodes, 700 edges)', () => {
  it('moving one node makes one new node and new edges only for the edges of that node', () => {
    const store = bigStore();
    const view = sheet(store);
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();

    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'n3', x: 7, y: 7 }] });
    const nodesAfter = view.nodes();
    const edgesAfter = view.edges();

    expect(changed(nodesBefore, nodesAfter)).toEqual(['n3']);
    expect(nodesAfter.find((node) => node.id === 'n3')?.position).toEqual({ x: 7, y: 7 });
    const attached = touching(edgesBefore, 'n3');

    expect(attached.length).toBeGreaterThan(0);
    expect(changed(edgesBefore, edgesAfter).sort()).toEqual(attached.sort());
  });

  it.each([
    ['x', { x: 5, y: 0 }],
    ['y', { x: 0, y: 5 }],
  ])(
    'moving a node along %s only still makes new the edges that run out of it and into it',
    (_axis, shift) => {
      const store = bigStore();
      const view = sheet(store);
      const edgesBefore = view.edges();
      const outgoing = edgesBefore.filter((edge) => edge.source === 'n3' && edge.target !== 'n3');
      const incoming = edgesBefore.filter((edge) => edge.target === 'n3' && edge.source !== 'n3');

      expect(outgoing.length).toBeGreaterThan(0);
      expect(incoming.length).toBeGreaterThan(0);
      const home = store.getState().schema.layout.nodes.n3 ?? { x: 0, y: 0 };

      store.getState().dispatch({
        type: 'moveNodes',
        moves: [{ id: 'n3', x: home.x + shift.x, y: home.y + shift.y }],
      });

      expect(changed(edgesBefore, view.edges()).sort()).toEqual(touching(edgesBefore, 'n3').sort());
    },
  );

  it.each([
    ['x', { x: 5, y: 0 }],
    ['y', { x: 0, y: 5 }],
  ])('moving a node along %s only makes the node new', (_axis, shift) => {
    const store = bigStore();
    const view = sheet(store);
    const before = view.nodes();
    const home = store.getState().schema.layout.nodes.n3 ?? { x: 0, y: 0 };

    store.getState().dispatch({
      type: 'moveNodes',
      moves: [{ id: 'n3', x: home.x + shift.x, y: home.y + shift.y }],
    });

    expect(changed(before, view.nodes())).toEqual(['n3']);
  });

  it('selecting one node changes that node only, and no edge', () => {
    const store = bigStore();
    const view = sheet(store);

    store.getState().select({ nodes: ['n5'], edges: [] });
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();

    expect(layerNow(store)).toBe(EDGE_RAISE);

    store.getState().select({ nodes: ['n6'], edges: [] });

    expect(changed(nodesBefore, view.nodes()).sort()).toEqual(['n5', 'n6']);
    expect(changed(edgesBefore, view.edges())).toEqual([]);
  });

  it('selecting a node with no edge leaves every edge alone', () => {
    const store = bigStore();
    const view = sheet(store);
    const edgesBefore = view.edges();

    store.getState().select({ nodes: [`n${NODES - 1}`], edges: [] });

    expect(changed(edgesBefore, view.edges())).toEqual([]);
  });

  it('selecting a node with edges raises the layer of names, and no edge is made anew for it', () => {
    const store = bigStore();
    const view = sheet(store);
    const edgesBefore = view.edges();

    expect(layerNow(store)).toBe(0);

    store.getState().select({ nodes: ['n3'], edges: [] });
    const edgesAfter = view.edges();

    expect(layerNow(store)).toBe(EDGE_RAISE);
    expect(changed(edgesBefore, edgesAfter)).toEqual([]);
    expect(edgesAfter).toBe(edgesBefore);

    store.getState().select({ nodes: [], edges: [] });

    expect(layerNow(store)).toBe(0);
    expect(view.edges()).toBe(edgesBefore);
  });

  it('selecting one edge, and then no edge, changes that edge only, though the layer of names moves', () => {
    const store = bigStore();
    const view = sheet(store);
    const edgesBefore = view.edges();

    store.getState().select({ nodes: [], edges: ['e10'] });
    const edgesSelected = view.edges();

    expect(layerNow(store)).toBe(EDGE_RAISE);
    expect(changed(edgesBefore, edgesSelected)).toEqual(['e10']);

    store.getState().select({ nodes: [], edges: [] });

    expect(layerNow(store)).toBe(0);
    expect(changed(edgesSelected, view.edges())).toEqual(['e10']);
  });

  it('selecting one edge while another is selected changes those two edges only', () => {
    const store = bigStore();
    const view = sheet(store);

    store.getState().select({ nodes: [], edges: ['e10'] });
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();

    store.getState().select({ nodes: [], edges: ['e11'] });

    expect(changed(edgesBefore, view.edges()).sort()).toEqual(['e10', 'e11']);
    expect(view.nodes()).toBe(nodesBefore);
  });

  it('a drag changes the dragged node and its edges only, at every step of the stream', () => {
    const store = bigStore();
    const view = sheet(store);
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();

    const step1 = new Map([['n3', { x: 40, y: 8 }]]);
    const nodes1 = view.nodes(step1);
    const edges1 = view.edges(step1);

    expect(changed(nodesBefore, nodes1)).toEqual(['n3']);
    expect(changed(edgesBefore, edges1).sort()).toEqual(touching(edgesBefore, 'n3').sort());

    const step2 = new Map([['n3', { x: 80, y: 16 }]]);

    expect(changed(nodes1, view.nodes(step2))).toEqual(['n3']);
    expect(changed(edges1, view.edges(step2)).sort()).toEqual(touching(edgesBefore, 'n3').sort());
  });

  it('the end of a drag, with the node committed where it was dropped, changes nothing more', () => {
    const store = bigStore();
    const view = sheet(store);
    const held = new Map([['n3', { x: 40, y: 8 }]]);
    const nodesHeld = view.nodes(held);
    const edgesHeld = view.edges(held);

    store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'n3', x: 40, y: 8 }] });

    expect(view.nodes()).toBe(nodesHeld);
    expect(view.edges()).toBe(edgesHeld);
  });

  it('returns the same array when nothing a node or an edge shows has changed', () => {
    const store = bigStore();
    const view = sheet(store);
    const nodes = view.nodes();
    const edges = view.edges();

    store.getState().dispatch({ type: 'renameSchema', name: 'Another name' });

    expect(view.nodes()).toBe(nodes);
    expect(view.edges()).toBe(edges);
  });

  it('is by value: the copies an undo of a removal hands out do not make the others new', () => {
    const store = bigStore();
    const view = sheet(store);
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();

    store.getState().dispatch({ type: 'removeNodes', ids: ['n3'] });
    view.nodes();
    view.edges();
    store.getState().undo();

    expect(changed(nodesBefore, view.nodes())).toEqual(['n3']);
    expect(changed(edgesBefore, view.edges()).sort()).toEqual(touching(edgesBefore, 'n3').sort());
  });
});

describe('the converters do not hand out what is out of date', () => {
  it('a renamed node has the new name, the others keep their objects', () => {
    const store = bigStore();
    const view = sheet(store);
    const before = view.nodes();

    store.getState().dispatch({ type: 'updateNode', id: 'n5', patch: { name: 'Renamed' } });
    const after = view.nodes();

    expect(changed(before, after)).toEqual(['n5']);
    expect(after.find((node) => node.id === 'n5')?.data.name).toBe('Renamed');
    store.getState().undo();
    expect(view.nodes().find((node) => node.id === 'n5')?.data.name).toBe('Node 5');
  });

  it('a node of another type has the look and the icon of the new type', () => {
    const store = bigStore();
    const view = sheet(store);
    const before = view.nodes().find((node) => node.id === 'n0');

    expect(before?.data.look).toBe('standard');

    store.getState().dispatch({ type: 'updateNode', id: 'n0', patch: { type: 'external' } });
    const after = view.nodes().find((node) => node.id === 'n0');

    expect(after).not.toBe(before);
    expect(after?.data).toMatchObject({ typeKey: 'external', look: 'external' });
  });

  it('a renamed edge shows the new name, one of another type shows the new type', () => {
    const store = bigStore();
    const view = sheet(store);
    const before = view.edges();

    expect(before.find((edge) => edge.id === 'e5')?.data?.label).toBe('HTTP');

    store.getState().dispatch({ type: 'updateEdge', id: 'e5', patch: { name: 'Orders' } });
    const named = view.edges();

    expect(changed(before, named)).toEqual(['e5']);
    expect(named.find((edge) => edge.id === 'e5')?.data?.label).toBe('Orders');

    store.getState().dispatch({ type: 'updateEdge', id: 'e5', patch: { type: 'grpc' } });
    const typed = view.edges();

    expect(changed(named, typed)).toEqual(['e5']);
    expect(typed.find((edge) => edge.id === 'e5')?.data?.typeKey).toBe('grpc');
    expect(typed.find((edge) => edge.id === 'e5')?.domAttributes).toMatchObject({
      'data-edge-type': 'grpc',
    });
  });

  it('a removed node and its edges are gone, and when they come back they are made anew', () => {
    const store = bigStore();
    const view = sheet(store);
    const nodesBefore = view.nodes();
    const edgesBefore = view.edges();
    const attached = touching(edgesBefore, 'n3');

    store.getState().dispatch({ type: 'removeNodes', ids: ['n3'] });
    const nodesGone = view.nodes();
    const edgesGone = view.edges();

    expect(nodesGone.some((node) => node.id === 'n3')).toBe(false);
    expect(edgesGone.some((edge) => attached.includes(edge.id))).toBe(false);

    store.getState().undo();
    const nodesBack = view.nodes();
    const edgesBack = view.edges();
    const node = nodesBack.find((candidate) => candidate.id === 'n3');

    expect(node).toBeDefined();
    expect(node).not.toBe(nodesBefore.find((candidate) => candidate.id === 'n3'));
    expect(node?.data.name).toBe('Node 3');

    for (const id of attached) {
      expect(edgesBack.find((edge) => edge.id === id)).not.toBe(
        edgesBefore.find((edge) => edge.id === id),
      );
    }
  });

  it.each(['from', 'to'] as const)(
    'an edge of the same id with another %s node is made anew, whatever the positions',
    (end) => {
      const first = bigSchema(10, 5);

      first.layout.nodes.n2 = { x: 400, y: 400 };
      first.layout.nodes.n7 = { x: 400, y: 400 };
      const second = structuredClone(first);
      const edgeIn = (schema: typeof first) => {
        const edge = schema.edges.find((candidate) => candidate.id === 'e1');

        if (edge === undefined) {
          throw new Error('no edge');
        }

        return edge;
      };

      edgeIn(first)[end].node = 'n2';
      edgeIn(second)[end].node = 'n7';
      const flowEdges = createFlowEdges();

      const before = flowEdges(first, new Set());
      const after = flowEdges(second, new Set());

      const find = (flows: SchemaFlowEdge[]) => flows.find((candidate) => candidate.id === 'e1');

      expect(find(after)).not.toBe(find(before));
      expect(find(after)?.[end === 'from' ? 'source' : 'target']).toBe('n7');
    },
  );

  it('keeps nothing of removed elements, and nothing is shared between two sheets', () => {
    const store = bigStore();
    const first = sheet(store);
    const second = sheet(store);
    const n3 = first.nodes().find((node) => node.id === 'n3') as SchemaFlowNode;

    expect(second.nodes().find((node) => node.id === 'n3')).not.toBe(n3);

    store.getState().dispatch({ type: 'removeNodes', ids: ['n3'] });
    first.nodes();
    store.getState().undo();
    // The entry of n3 went with the node; the copy the undo made is a node of its own
    expect(first.nodes().find((node) => node.id === 'n3')).not.toBe(n3);
  });

  it('a loop is drawn from the right side to the top side whatever the positions', () => {
    const store = bigStore();
    const view = sheet(store);
    const loop = view.edges().find((edge) => edge.id === 'e0');

    expect(loop).toMatchObject({ type: 'selfLoop', sourceHandle: 'right', targetHandle: 'top' });
  });
});
