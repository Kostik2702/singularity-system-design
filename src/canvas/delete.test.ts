import { describe, expect, it, vi } from 'vitest';
import { createEditorStore } from '@/editor';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops';
import { handleDelete } from './delete';
import { sampleSchema } from './testing/fixtures';

describe('handleDelete', () => {
  it('removes all selected nodes with one command', () => {
    const dispatch = vi.fn<(command: EditorCommand) => { ok: true }>(() => ({ ok: true }));

    handleDelete(
      { nodes: ['n_ui', 'n_note'], edges: [] },
      { dispatch, onRejected: vi.fn(), getSchema: sampleSchema },
    );
    expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'removeNodes',
      ids: ['n_ui', 'n_note'],
    });
  });

  it('does nothing when no node is selected', () => {
    const dispatch = vi.fn<(command: EditorCommand) => { ok: true }>(() => ({ ok: true }));

    handleDelete(
      { nodes: [], edges: [] },
      { dispatch, onRejected: vi.fn(), getSchema: sampleSchema },
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('reports a rejected removal', () => {
    const error = new ModelError('not_found', 'gone');
    const onRejected = vi.fn();

    handleDelete(
      { nodes: ['x'], edges: [] },
      { dispatch: () => ({ ok: false, error }), onRejected, getSchema: sampleSchema },
    );
    expect(onRejected).toHaveBeenCalledExactlyOnceWith(error);
  });
});

function deleteDeps(overrides: Partial<Parameters<typeof handleDelete>[1]> = {}) {
  const schema = sampleSchema();

  schema.edges.push(
    { id: 'e_2', type: 'async', from: { node: 'n_ext' }, to: { node: 'n_odd' } },
    { id: 'e_3', type: 'data', from: { node: 'n_odd' }, to: { node: 'n_note' } },
  );
  const commands: EditorCommand[] = [];
  const onRejected = vi.fn();
  const deps = {
    dispatch: (command: EditorCommand) => {
      commands.push(command);

      return { ok: true } as const;
    },
    onRejected,
    getSchema: () => schema,
    ...overrides,
  };

  return { deps, commands, onRejected };
}

describe('handleDelete: edges', () => {
  it('removes the selected edges with one removeEdges, and nothing else', () => {
    const context = deleteDeps();

    handleDelete({ nodes: [], edges: ['e_1', 'e_2'] }, context.deps);
    expect(context.commands).toEqual([{ type: 'removeEdges', ids: ['e_1', 'e_2'] }]);
  });

  it('sends one removeSelection: the node and only the edge selected on its own', () => {
    const context = deleteDeps();

    // React Flow lists e_1 and e_2 because n_ext goes; only e_3 was selected on its own
    handleDelete({ nodes: ['n_ext'], edges: ['e_1', 'e_2', 'e_3'] }, context.deps);
    expect(context.commands).toEqual([
      { type: 'removeSelection', nodes: ['n_ext'], edges: ['e_3'] },
    ]);
  });

  it('sends no removeEdges when every listed edge belongs to a removed node', () => {
    const context = deleteDeps();

    handleDelete({ nodes: ['n_ext'], edges: ['e_1', 'e_2'] }, context.deps);
    expect(context.commands).toEqual([{ type: 'removeNodes', ids: ['n_ext'] }]);
  });

  it('skips an edge id the schema does not have instead of failing the whole delete', () => {
    const context = deleteDeps();

    handleDelete({ nodes: [], edges: ['ghost', 'e_2'] }, context.deps);
    expect(context.commands).toEqual([{ type: 'removeEdges', ids: ['e_2'] }]);
    const none = deleteDeps();

    handleDelete({ nodes: [], edges: ['ghost'] }, none.deps);
    expect(none.commands).toEqual([]);
  });

  it('reports a rejected removeSelection once; it is the only command sent', () => {
    const error = new ModelError('not_found', 'gone');
    const context = deleteDeps({ dispatch: () => ({ ok: false, error }) });
    const dispatch = vi.spyOn(context.deps, 'dispatch');

    handleDelete({ nodes: ['n_ui'], edges: ['e_2'] }, context.deps);
    expect(context.onRejected).toHaveBeenCalledExactlyOnceWith(error);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('Delete on a node plus an edge selected on its own is one undo step in a real store', () => {
    const schema = sampleSchema();

    schema.edges.push({ id: 'e_3', type: 'data', from: { node: 'n_odd' }, to: { node: 'n_note' } });
    const store = createEditorStore(schema);
    const before = structuredClone(store.getState().schema);
    const onRejected = vi.fn();

    handleDelete(
      { nodes: ['n_ext'], edges: ['e_3'] },
      {
        dispatch: (command) => store.getState().dispatch(command),
        onRejected,
        getSchema: () => store.getState().schema,
      },
    );
    const after = store.getState().schema;

    expect(after.nodes.some((node) => node.id === 'n_ext')).toBe(false);
    expect(after.edges.some((edge) => edge.id === 'e_3')).toBe(false);
    store.getState().undo();
    expect(store.getState().schema).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(onRejected).not.toHaveBeenCalled();
  });
});
