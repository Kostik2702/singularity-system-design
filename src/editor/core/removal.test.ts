import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore } from './store';
import { deleteSelection } from './commands';
import { createClock } from './test-support';
import { base, setup, rename, run, undo, redo } from './testing/store-steps';

describe('removeSelection', () => {
  // Unknown fields on elements and in the layout must survive the round trip
  const rich = (): SchemaFile => {
    const schema = base();

    Object.assign(schema.nodes[1]!, { 'x-note': { k: [1, 2] } });
    Object.assign(schema.edges[2]!, { 'x-note': 'keep' });
    Object.assign(schema.layout.edges['e3']!, { 'x-layout': true });

    return schema;
  };

  const richStore = () => createEditorStore(rich(), { now: createClock().now });
  const SELECTION: EditorCommand = { type: 'removeSelection', nodes: ['b'], edges: ['e3'] };

  it('removes nodes with their edges and the separately selected edges in one command', () => {
    const store = richStore();

    run(store, SELECTION);
    const schema = store.getState().schema;

    expect(schema.nodes.map((node) => node.id)).toEqual(['a', 'c']);
    expect(schema.edges).toEqual([]);
    expect(Object.keys(schema.layout.nodes)).toEqual(['a', 'c']);
    expect(schema.layout.edges).toEqual({});
  });

  it('one undo brings back everything exactly, one redo removes it again', () => {
    const store = richStore();

    run(store, SELECTION);
    const after = structuredClone(store.getState().schema);

    expect(after.nodes.map((node) => node.id)).toEqual(['a', 'c']);
    undo(store);
    expect(store.getState().schema).toEqual(rich());
    // Arrays keep their order byte for byte; only the key order inside the layout maps may differ
    const restored = store.getState().schema;

    expect(JSON.stringify([restored.nodes, restored.edges])).toBe(
      JSON.stringify([rich().nodes, rich().edges]),
    );
    expect(store.getState().canUndo).toBe(false);
    redo(store);
    expect(store.getState().schema).toEqual(after);
    expect(store.getState().canRedo).toBe(false);
  });

  it('deleteSelection on a mix of nodes and edges is one undo step', () => {
    const store = richStore();

    deleteSelection(store.getState().schema, { nodes: ['a'], edges: ['e2'] }, (command) => {
      return store.getState().dispatch(command).ok;
    });

    expect(store.getState().schema.edges.map((edge) => edge.id)).toEqual([]);
    expect(store.getState().schema.nodes.map((node) => node.id)).toEqual(['b', 'c']);
    undo(store);
    expect(store.getState().schema).toEqual(rich());
    expect(store.getState().canUndo).toBe(false);
  });

  it('accepts an edge that is listed and also goes with a removed node', () => {
    const store = richStore();

    run(store, { type: 'removeSelection', nodes: ['b'], edges: ['e1', 'e3'] });
    expect(store.getState().schema.edges).toEqual([]);
    undo(store);
    expect(store.getState().schema).toEqual(rich());
  });

  it.each([
    ['an unknown node', { nodes: ['b', 'nope'], edges: ['e3'] }],
    ['an unknown edge', { nodes: ['b'], edges: ['e3', 'nope'] }],
  ])('rejects %s: schema and history stay as they were', (_name, ids) => {
    const store = richStore();

    run(store, rename('R'));
    const before = store.getState().schema;
    const result = store.getState().dispatch({ type: 'removeSelection', ...ids });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.code).toBe('not_found');
    }

    expect(store.getState().schema).toBe(before);
    undo(store);
    expect(store.getState().canUndo).toBe(false);
  });

  it('an empty selection changes nothing and adds no history entry', () => {
    const store = richStore();

    run(store, { type: 'removeSelection', nodes: [], edges: [] });
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('removeNodes / removeEdges with nothing to remove', () => {
  it.each([
    ['removeNodes', { type: 'removeNodes', ids: [] }],
    ['removeEdges', { type: 'removeEdges', ids: [] }],
  ] as [string, EditorCommand][])(
    '%s([]) changes nothing and adds no history entry',
    (_, command) => {
      const { store } = setup();
      const before = store.getState().schema;

      run(store, command);
      expect(store.getState().schema).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().isDirty).toBe(false);
    },
  );

  it('does not take the place of the real previous step', () => {
    const { store } = setup();

    run(store, rename('R'));
    run(store, { type: 'removeNodes', ids: [] });
    run(store, { type: 'removeEdges', ids: [] });
    undo(store);
    expect(store.getState().schema.name).toBe('Overview');
    expect(store.getState().canUndo).toBe(false);
  });

  it('does not cut off the redo branch', () => {
    const { store } = setup();

    run(store, rename('R'));
    undo(store);
    run(store, { type: 'removeNodes', ids: [] });
    expect(store.getState().canRedo).toBe(true);
  });

  it('unknown ids are rejected as before: not_found, schema and history untouched', () => {
    const { store } = setup();
    const before = store.getState().schema;

    for (const command of [
      { type: 'removeNodes', ids: ['nope'] },
      { type: 'removeEdges', ids: ['nope'] },
    ] as EditorCommand[]) {
      const result = store.getState().dispatch(command);

      expect(result.ok).toBe(false);

      if (!result.ok) {
        expect(result.error.code).toBe('not_found');
      }
    }

    expect(store.getState().schema).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });
});
