import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n } from '../i18n';
import { Canvas } from './canvas';
import { bigSchema } from './fixtures';

// How often the body of a node, the line of an edge and the name of an edge are drawn: one `Icon`
// per node (the nodes of this sheet are not notes), one `FlowEdge` or `SelfLoopEdge` per edge, one
// `EdgeLabel` per edge.
const drawn = { nodes: 0, lines: 0, edges: 0 };

vi.mock('../ui/components/icon/icon', async (importOriginal) => {
  const original = await importOriginal<typeof import('../ui/components/icon/icon')>();
  return {
    ...original,
    Icon: (props: Parameters<typeof original.Icon>[0]) => {
      drawn.nodes++;
      return original.Icon(props);
    },
  };
});
vi.mock('./flow-edge', async (importOriginal) => {
  const original = await importOriginal<typeof import('./flow-edge')>();
  return {
    ...original,
    FlowEdge: (props: Parameters<typeof original.FlowEdge>[0]) => {
      drawn.lines++;
      return original.FlowEdge(props);
    },
  };
});
vi.mock('./self-loop-edge', async (importOriginal) => {
  const original = await importOriginal<typeof import('./self-loop-edge')>();
  return {
    ...original,
    SelfLoopEdge: (props: Parameters<typeof original.SelfLoopEdge>[0]) => {
      drawn.lines++;
      return original.SelfLoopEdge(props);
    },
  };
});
vi.mock('./edge-label', async (importOriginal) => {
  const original = await importOriginal<typeof import('./edge-label')>();
  return {
    ...original,
    EdgeLabel: (props: Parameters<typeof original.EdgeLabel>[0]) => {
      drawn.edges++;
      return original.EdgeLabel(props);
    },
  };
});

const NODES = 500;
const EDGES = 700;
/** The most nodes one edit of one node may draw again: the node itself, with room for its neighbours. */
const MOST_NODES = 5;

beforeAll(() => {
  initI18n('en');
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 1000, 800),
  );
  Object.defineProperties(HTMLElement.prototype, {
    offsetWidth: { configurable: true, get: () => 1000 },
    offsetHeight: { configurable: true, get: () => 800 },
  });
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 40, height: 12 }),
  });
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m22 = 1;
      constructor(public transform?: string) {}
    },
  );
});

afterEach(cleanup);

async function mountBig(): Promise<EditorStore> {
  const store = createEditorStore(bigSchema(NODES, EDGES));
  render(
    <EditorProvider store={store}>
      <Canvas />
    </EditorProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(screen.getAllByTestId('canvas-node')).toHaveLength(NODES);
  expect(screen.getAllByTestId('canvas-edge')).toHaveLength(EDGES);
  return store;
}

/** What one edit draws again: the bodies of nodes, the lines of edges, and the names of edges. */
async function drawnBy(edit: () => void): Promise<{ nodes: number; lines: number; edges: number }> {
  drawn.nodes = 0;
  drawn.lines = 0;
  drawn.edges = 0;
  await act(async () => edit());
  return { ...drawn };
}

describe('the sheet draws again only what an edit changed (500 nodes, 700 edges)', () => {
  it('a move of one node draws that node and its edges', async () => {
    const store = await mountBig();
    const result = await drawnBy(() =>
      store.getState().dispatch({ type: 'moveNodes', moves: [{ id: 'n3', x: 7, y: 7 }] }),
    );
    expect(result.nodes).toBeGreaterThan(0);
    expect(result.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(result.edges).toBeLessThanOrEqual(10);
  });

  it('the selection of one node draws the nodes that change, not the sheet', async () => {
    const store = await mountBig();
    const result = await drawnBy(() => store.getState().select({ nodes: ['n4'], edges: [] }));
    expect(result.nodes).toBeGreaterThan(0);
    expect(result.nodes).toBeLessThanOrEqual(MOST_NODES);
  });

  it('the selection of a node with edges, and its release, draw no line: the layer of names does not reach them', async () => {
    const store = await mountBig();
    const nameZ = () => screen.getAllByTestId('canvas-edge-label').map((el) => el.style.zIndex);
    expect(new Set(nameZ())).toEqual(new Set(['0']));

    const selected = await drawnBy(() => store.getState().select({ nodes: ['n3'], edges: [] }));
    expect(selected.nodes).toBeGreaterThan(0);
    expect(selected.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(selected.lines).toBe(0);
    // the names are the ones that follow the layer: they are all drawn again, and all lie higher
    expect(nameZ()).toHaveLength(EDGES);
    expect(new Set(nameZ())).toEqual(new Set(['1000']));

    const released = await drawnBy(() => store.getState().select({ nodes: [], edges: [] }));
    expect(released.nodes).toBeGreaterThan(0);
    expect(released.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(released.lines).toBe(0);
    expect(new Set(nameZ())).toEqual(new Set(['0']));
  });

  it('the selection of one edge draws that line only', async () => {
    const store = await mountBig();
    const result = await drawnBy(() => store.getState().select({ nodes: [], edges: ['e5'] }));
    expect(result.nodes).toBe(0);
    expect(result.lines).toBeGreaterThan(0);
    expect(result.lines).toBeLessThanOrEqual(3);
    expect(
      new Set(screen.getAllByTestId('canvas-edge-label').map((el) => el.style.zIndex)),
    ).toEqual(new Set(['1000']));
  });

  it('a new name of a node and its undo draw that node and the edges at it, no other edge', async () => {
    const store = await mountBig();
    // the spoken name of an edge has the names of its ends in it, so those edges are made anew
    const atNode = store
      .getState()
      .schema.edges.filter((edge) => edge.from.node === 'n5' || edge.to.node === 'n5').length;
    expect(atNode).toBeGreaterThan(0);
    const renamed = await drawnBy(() =>
      store.getState().dispatch({ type: 'updateNode', id: 'n5', patch: { name: 'Abc' } }),
    );
    expect(renamed.nodes).toBeGreaterThan(0);
    expect(renamed.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(renamed.edges).toBeGreaterThan(0);
    expect(renamed.edges).toBeLessThanOrEqual(atNode);

    const undone = await drawnBy(() => store.getState().undo());
    expect(undone.nodes).toBeGreaterThan(0);
    expect(undone.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(undone.edges).toBeGreaterThan(0);
    expect(undone.edges).toBeLessThanOrEqual(atNode);
  });

  it('a new name of a node without edges draws no edge', async () => {
    const store = await mountBig();
    const { schema } = store.getState();
    const id = `n${NODES - 1}`;
    expect(schema.edges.some((edge) => edge.from.node === id || edge.to.node === id)).toBe(false);
    const renamed = await drawnBy(() =>
      store.getState().dispatch({ type: 'updateNode', id, patch: { name: 'Abc' } }),
    );
    expect(renamed.nodes).toBeGreaterThan(0);
    expect(renamed.edges).toBe(0);
    expect(renamed.lines).toBe(0);
  });

  it('a new name of an edge draws that edge only, and no node', async () => {
    const store = await mountBig();
    const result = await drawnBy(() =>
      store.getState().dispatch({ type: 'updateEdge', id: 'e5', patch: { name: 'Orders' } }),
    );
    expect(result.nodes).toBe(0);
    expect(result.edges).toBeGreaterThan(0);
    expect(result.edges).toBeLessThanOrEqual(3);
  });

  it('the removal of a node and its undo draw the node and its edges, not the others', async () => {
    const store = await mountBig();
    const removed = await drawnBy(() =>
      store.getState().dispatch({ type: 'removeNodes', ids: ['n3'] }),
    );
    expect(removed.nodes).toBe(0);
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(NODES - 1);

    const undone = await drawnBy(() => store.getState().undo());
    expect(undone.nodes).toBeGreaterThan(0);
    expect(undone.nodes).toBeLessThanOrEqual(MOST_NODES);
    expect(screen.getAllByTestId('canvas-node')).toHaveLength(NODES);
  });
});
