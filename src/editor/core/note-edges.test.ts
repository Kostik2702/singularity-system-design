import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { blankSchema } from '@/model/fixtures';
import { serializeSchema } from '@/storage/serialization';
import { MERGE_WINDOW_MS, createEditorStore } from './store';

/** `s` has an edge in, one out and a loop; `t` keeps its own edge. */
function schema(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 's', type: 'service', name: 'S', description: 'keep me' },
      { id: 'c', type: 'database', name: 'C' },
      { id: 't', type: 'cache', name: 'T' },
    ],
    edges: [
      { id: 'in', type: 'http', from: { node: 'a' }, to: { node: 's' } },
      { id: 'out', type: 'grpc', from: { node: 's' }, to: { node: 'c' }, name: 'Q' },
      { id: 'loop', type: 'async', from: { node: 's' }, to: { node: 's' } },
      { id: 'own', type: 'http', from: { node: 'a' }, to: { node: 't' } },
    ],
    layout: {
      nodes: { a: { x: 1, y: 1 }, s: { x: 2, y: 2 }, c: { x: 3, y: 3 }, t: { x: 4, y: 4 } },
      edges: {
        in: { waypoints: [] },
        out: { waypoints: [{ x: 9, y: 9 }] },
        loop: { waypoints: [] },
        own: { waypoints: [{ x: 5, y: 5 }] },
      },
    },
  });
}

const toNote: EditorCommand = { type: 'updateNode', id: 's', patch: { type: 'note' } };

function bytes(store: EditorStore) {
  return serializeSchema(store.getState().schema);
}

function edgeIds(store: EditorStore) {
  return store.getState().schema.edges.map((edge) => edge.id);
}

describe('a node becomes a note', () => {
  it('removes its edges at once; one undo brings back the type and the edges byte for byte, redo removes them again', () => {
    const store = createEditorStore(schema());
    const before = bytes(store);

    expect(store.getState().dispatch(toNote)).toEqual({ ok: true });
    const after = bytes(store);

    expect(after).not.toBe(before);
    const { layout, nodes } = store.getState().schema;
    const left = {
      edges: edgeIds(store),
      layout: Object.keys(layout.edges),
      type: nodes.find((node) => node.id === 's')?.type,
    };

    expect(left).toEqual({ edges: ['own'], layout: ['own'], type: 'note' });

    // One command is one history entry: the first undo is the last one
    store.getState().undo();
    expect(bytes(store)).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().isDirty).toBe(false);

    store.getState().redo();
    expect(bytes(store)).toBe(after);
    expect(edgeIds(store)).toEqual(['own']);
    expect(store.getState().canRedo).toBe(false);

    store.getState().undo();
    expect(bytes(store)).toBe(before);
  });

  it('an edge that was selected goes out of the selection with the edge, and undo does not bring the selection back', () => {
    const store = createEditorStore(schema());

    store.getState().select({ nodes: ['s'], edges: ['out', 'own'] });
    store.getState().dispatch(toNote);
    expect(store.getState().selection).toEqual({ nodes: ['s'], edges: ['own'] });
    store.getState().undo();
    expect(store.getState().selection).toEqual({ nodes: ['s'], edges: ['own'] });
  });

  it('a node without edges changes only its type: one entry, the edge lists are the same objects', () => {
    const store = createEditorStore(
      blankSchema({
        nodes: [{ id: 'n', type: 'service', name: 'N' }],
        layout: { nodes: { n: { x: 0, y: 0 } }, edges: {} },
      }),
    );
    const { edges, layout } = store.getState().schema;

    store.getState().dispatch({ type: 'updateNode', id: 'n', patch: { type: 'note' } });
    expect(store.getState().schema.edges).toBe(edges);
    expect(store.getState().schema.layout).toBe(layout);
    store.getState().undo();
    expect(store.getState().canUndo).toBe(false);
  });

  it('a note turned into another type keeps what it has, and that is its own undo step', () => {
    // Two type changes of one node inside the merge window would be one entry (`mergeKey`)
    let time = 1_000_000;
    const store = createEditorStore(schema(), { now: () => time });

    store.getState().dispatch(toNote);
    const note = bytes(store);

    time += MERGE_WINDOW_MS + 1;
    store.getState().dispatch({ type: 'updateNode', id: 's', patch: { type: 'cache' } });
    expect(edgeIds(store)).toEqual(['own']);
    store.getState().undo();
    expect(bytes(store)).toBe(note);
  });
});

describe('an edge to a note', () => {
  it('is rejected by the store as a model error and leaves no history entry', () => {
    const store = createEditorStore(schema());

    store.getState().dispatch(toNote);
    const noted = bytes(store);
    const result = store.getState().dispatch({
      type: 'addEdge',
      args: { id: 'x', type: 'http', from: 'a', to: 's' },
    });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.code).toBe('note_edge');
    }

    expect(bytes(store)).toBe(noted);
    // The only entry is still the type change
    store.getState().undo();
    expect(store.getState().canUndo).toBe(false);
  });
});
