import { act, cleanup, render } from '@testing-library/react';
import type { ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEditorStore, EditorProvider, type EditorStore } from '../editor';
import { initI18n } from '../i18n';
import { Canvas } from './canvas';
import { sampleSchema } from './fixtures';

// The handlers of the sheet read the schema through a ref, so that they keep their identity while
// the schema changes. These tests change the schema AFTER the sheet is drawn and only then call the
// handlers React Flow was given, to prove each of them sees the schema of the event, not of the
// opening. jsdom cannot make React Flow raise a connection or a delete, so ReactFlow is a stub
// that keeps its props; everything else of `@xyflow/react` stays real.
const flow = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('@xyflow/react', async (importOriginal) => {
  const original = await importOriginal<typeof import('@xyflow/react')>();
  return {
    ...original,
    ReactFlow: (props: unknown) => {
      flow.props = props;
      return null;
    },
  };
});

const handlers = () => flow.props as ReactFlowProps;

beforeAll(() => {
  initI18n('en');
});

afterEach(() => {
  cleanup();
  flow.props = null;
});

/** Draws the sheet over the sample schema, then runs `change` on the store: the sheet is already open. */
function openThenChange(change: (store: EditorStore) => void): EditorStore {
  const store = createEditorStore(sampleSchema());
  render(
    <EditorProvider store={store}>
      <Canvas />
    </EditorProvider>,
  );
  expect(flow.props).not.toBeNull();
  act(() => change(store));
  return store;
}

const addNode = (store: EditorStore, id: string, type = 'service') =>
  store.getState().dispatch({
    type: 'addNode',
    args: { id, type, name: id, position: { x: 480, y: 0 } },
  });

describe('Canvas handlers see the schema of the event, not of the opening', () => {
  it('onConnect adds the edge to a node that was added after the sheet opened', () => {
    const store = openThenChange((s) => addNode(s, 'n_new'));
    act(() =>
      handlers().onConnect?.({
        source: 'n_ui',
        target: 'n_new',
        sourceHandle: null,
        targetHandle: null,
      }),
    );
    const edges = store.getState().schema.edges;
    expect(edges).toHaveLength(2);
    expect(edges[1]).toMatchObject({ from: { node: 'n_ui' }, to: { node: 'n_new' } });
  });

  it('onConnectEnd adds the edge when a drag ends on the body of a node that was added after opening', () => {
    const store = openThenChange((s) => addNode(s, 'n_new'));
    const body = document.createElement('div');
    body.dataset.nodeId = 'n_new';
    // the node under the pointer is the one the browser lists at the point of the release; jsdom
    // has no `elementsFromPoint`
    Object.defineProperty(document, 'elementsFromPoint', {
      configurable: true,
      value: () => [body],
    });
    const event = new MouseEvent('mouseup', { clientX: 10, clientY: 10 });
    try {
      act(() =>
        handlers().onConnectEnd?.(event, {
          fromNode: { id: 'n_ui' },
          toHandle: null,
        } as unknown as Parameters<NonNullable<ReactFlowProps['onConnectEnd']>>[1]),
      );
    } finally {
      Reflect.deleteProperty(document, 'elementsFromPoint');
    }
    const edges = store.getState().schema.edges;
    expect(edges).toHaveLength(2);
    expect(edges[1]).toMatchObject({ from: { node: 'n_ui' }, to: { node: 'n_new' } });
  });

  describe('isValidConnection', () => {
    const valid = (source: string, target: string) =>
      handlers().isValidConnection?.({ source, target, sourceHandle: null, targetHandle: null });

    it('accepts a node that was added after opening', () => {
      openThenChange((s) => addNode(s, 'n_new'));
      expect(valid('n_ui', 'n_new')).toBe(true);
    });

    it('refuses a node that became a note after opening', () => {
      openThenChange((s) =>
        s.getState().dispatch({ type: 'updateNode', id: 'n_ext', patch: { type: 'note' } }),
      );
      expect(valid('n_ui', 'n_ext')).toBe(false);
    });

    it('refuses a node that was removed after opening', () => {
      openThenChange((s) => s.getState().dispatch({ type: 'removeNodes', ids: ['n_ext'] }));
      expect(valid('n_ui', 'n_ext')).toBe(false);
    });
  });

  it('onNodesChange moves a node that was added after opening', () => {
    const store = openThenChange((s) => addNode(s, 'n_new'));
    const changes = [
      { type: 'position', id: 'n_new', position: { x: 80, y: 40 }, dragging: false },
    ];
    act(() =>
      handlers().onNodesChange?.({ toArray: () => changes } as unknown as Parameters<
        NonNullable<ReactFlowProps['onNodesChange']>
      >[0]),
    );
    expect(store.getState().schema.layout.nodes['n_new']).toEqual({ x: 80, y: 40 });
  });

  it('onBeforeDelete removes an edge that was added after opening', async () => {
    const store = openThenChange((s) =>
      s.getState().dispatch({
        type: 'addEdge',
        args: { id: 'e_new', type: 'generic', from: 'n_ui', to: 'n_odd' },
      }),
    );
    const before = handlers().onBeforeDelete;
    await act(async () => {
      await before?.({ nodes: [], edges: [{ id: 'e_new' }] } as unknown as Parameters<
        NonNullable<typeof before>
      >[0]);
    });
    expect(store.getState().schema.edges.map((e) => e.id)).toEqual(['e_1']);
  });
});
