import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops';
import { HISTORY_LIMIT, createEditorStore } from './store';
import {
  base,
  setup,
  rename,
  nodeName,
  addServiceNode,
  run,
  undo,
  redo,
} from './testing/store-steps';

describe('errors', () => {
  it('a failing command returns the ModelError, keeps the schema reference and adds no history', () => {
    const { store } = setup();
    const before = store.getState().schema;
    const result = store
      .getState()
      .dispatch({ type: 'addEdge', args: { id: 'x', type: 'http', from: 'a', to: 'nope' } });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ModelError);
      expect(result.error.code).toBe('unknown_node');
    }

    const state = store.getState();

    expect(state.schema).toBe(before);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);
    undo(store);
    expect(store.getState().schema).toBe(before);
  });

  it('a failing command does not touch existing history or redo', () => {
    const { store, clock } = setup();

    run(store, rename('One'));
    clock.advance(5000);
    run(store, rename('Two'));
    undo(store);
    const before = store.getState().schema;
    const result = store.getState().dispatch(nodeName('zzz', 'X'));

    expect(result.ok).toBe(false);
    expect(store.getState().schema).toBe(before);
    expect(store.getState().canRedo).toBe(true);
    redo(store);
    expect(store.getState().schema.name).toBe('Two');
  });

  it('rethrows an error that is not a ModelError and leaves the state alone', () => {
    const { store } = setup();
    const before = store.getState().schema;
    const poisoned = {
      type: 'removeNodes',
      get ids(): string[] {
        throw new TypeError('boom');
      },
    } as unknown as EditorCommand;

    expect(() => store.getState().dispatch(poisoned)).toThrow(TypeError);
    expect(store.getState().schema).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('a command that changes nothing adds no history entry', () => {
    const { store } = setup();
    const before = store.getState().schema;

    run(store, rename('Overview')); // Same name as now
    run(store, { type: 'moveNodes', moves: [] });
    const state = store.getState();

    expect(state.schema).toBe(before);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);
  });
});

describe('isDirty', () => {
  it('is false at the start, true after an edit, false after markSaved', () => {
    const { store } = setup();

    expect(store.getState().isDirty).toBe(false);
    run(store, rename('R1'));
    expect(store.getState().isDirty).toBe(true);
    store.getState().markSaved();
    expect(store.getState().isDirty).toBe(false);
  });

  it('undo to the saved state clears it, undo further and redo set and clear it again', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(5000);
    run(store, rename('R2'));
    store.getState().markSaved();
    clock.advance(5000);
    run(store, addServiceNode('d'));
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().isDirty).toBe(false);
    undo(store);
    expect(store.getState().isDirty).toBe(true);
    redo(store);
    expect(store.getState().isDirty).toBe(false);
    redo(store);
    expect(store.getState().isDirty).toBe(true);
  });

  it('undo from the initial saved state and back is clean at the right places', () => {
    const { store } = setup();

    run(store, rename('R1'));
    undo(store);
    expect(store.getState().isDirty).toBe(false);
    redo(store);
    expect(store.getState().isDirty).toBe(true);
  });

  it('stays dirty when a new command after undo cuts off the saved state', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(5000);
    run(store, addServiceNode('d'));
    store.getState().markSaved();
    undo(store);
    expect(store.getState().isDirty).toBe(true);
    clock.advance(5000);
    run(store, addServiceNode('e')); // The saved state (with d) is cut off
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().isDirty).toBe(true);
    redo(store);
    redo(store);
    expect(store.getState().isDirty).toBe(true);
    store.getState().markSaved();
    expect(store.getState().isDirty).toBe(false);
  });

  it('a new command after undo that keeps the saved state reachable does not lose it', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    store.getState().markSaved();
    clock.advance(5000);
    run(store, addServiceNode('d'));
    undo(store); // Back to the saved state
    expect(store.getState().isDirty).toBe(false);
    clock.advance(5000);
    run(store, addServiceNode('e')); // Cuts off "d", not the saved state
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().isDirty).toBe(false);
  });

  it('stays dirty when the saved state is evicted by the history limit', () => {
    const { store, clock } = setup();

    store.getState().markSaved(); // Saved = the initial state

    for (let i = 1; i <= HISTORY_LIMIT; i++) {
      clock.advance(5000);
      run(store, addServiceNode(`n${i}`));
    }

    // 200 entries: the initial state is still reachable
    for (let i = 0; i < HISTORY_LIMIT; i++) {
      undo(store);
    }

    expect(store.getState().isDirty).toBe(false);

    for (let i = 0; i < HISTORY_LIMIT; i++) {
      redo(store);
    }

    clock.advance(5000);
    run(store, addServiceNode('extra')); // Evicts the oldest entry, so the initial state is unreachable

    for (let i = 0; i < HISTORY_LIMIT; i++) {
      undo(store);
    }

    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().isDirty).toBe(true);
    store.getState().markSaved();
    expect(store.getState().isDirty).toBe(false);
  });

  it('a no-op command does not make the document dirty', () => {
    const { store } = setup();

    run(store, rename('Overview'));
    expect(store.getState().isDirty).toBe(false);
  });
});

describe('selection', () => {
  it('select drops ids that are not in the schema and duplicates', () => {
    const { store } = setup();

    store.getState().select({ nodes: ['a', 'zzz', 'a'], edges: ['e2', 'a'] });
    expect(store.getState().selection).toEqual({ nodes: ['a'], edges: ['e2'] });
  });

  it('select does not keep the array passed by the caller', () => {
    const { store } = setup();
    const nodes = ['a'];

    store.getState().select({ nodes, edges: [] });
    nodes.push('b');
    expect(store.getState().selection.nodes).toEqual(['a']);
  });

  it('an unchanged selection keeps its object identity', () => {
    const { store } = setup();

    store.getState().select({ nodes: ['a'], edges: [] });
    const first = store.getState().selection;

    store.getState().select({ nodes: ['a'], edges: [] });
    expect(store.getState().selection).toBe(first);
  });

  it('removes deleted elements from the selection after a command', () => {
    const { store } = setup();

    store.getState().select({ nodes: ['a', 'b', 'c'], edges: ['e1', 'e2', 'e3'] });
    run(store, { type: 'removeNodes', ids: ['b'] }); // Takes e1 and e2 too
    expect(store.getState().selection).toEqual({ nodes: ['a', 'c'], edges: ['e3'] });
  });

  it('removes an added element from the selection after undoing its addition', () => {
    const { store } = setup();

    run(store, addServiceNode('d'));
    store.getState().select({ nodes: ['d'], edges: [] });
    expect(store.getState().selection.nodes).toEqual(['d']);
    undo(store);
    expect(store.getState().selection).toEqual({ nodes: [], edges: [] });
    redo(store);
    expect(store.getState().selection).toEqual({ nodes: [], edges: [] });
  });

  it('is not part of the history: selecting does not create entries or make the document dirty', () => {
    const { store } = setup();

    store.getState().select({ nodes: ['a'], edges: [] });
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().isDirty).toBe(false);
  });

  it('keeps unaffected selected elements when something else changes', () => {
    const { store } = setup();

    store.getState().select({ nodes: ['a'], edges: ['e3'] });
    run(store, rename('R1'));
    expect(store.getState().selection).toEqual({ nodes: ['a'], edges: ['e3'] });
  });
});

describe('replaceSchema', () => {
  it('replaces the schema and resets history, selection and the dirty flag', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(5000);
    run(store, addServiceNode('d'));
    undo(store);
    store.getState().select({ nodes: ['a'], edges: [] });
    expect(store.getState().isDirty).toBe(true);

    const fresh: SchemaFile = { ...base(), id: 'sch_2', name: 'Other' };

    store.getState().replaceSchema(fresh);
    const state = store.getState();

    expect(state.schema).toBe(fresh);
    expect(state.selection).toEqual({ nodes: [], edges: [] });
    expect(state.canUndo).toBe(false);
    expect(state.canRedo).toBe(false);
    expect(state.isDirty).toBe(false);
    undo(store);
    redo(store);
    expect(store.getState().schema).toBe(fresh);
  });

  it('works on the new schema afterwards, with a clean dirty baseline', () => {
    const { store } = setup();

    run(store, rename('R1'));
    store.getState().replaceSchema({ ...base(), name: 'Other' });
    run(store, rename('R2'));
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().schema.name).toBe('Other');
    expect(store.getState().isDirty).toBe(false);
  });

  it('does not merge the first edit after a replace with an edit before it', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    store.getState().replaceSchema({ ...base(), name: 'Other' });
    clock.advance(10);
    run(store, rename('R2'));
    undo(store);
    expect(store.getState().schema.name).toBe('Other');
  });
});

describe('store contract', () => {
  it('uses Date.now by default', () => {
    const store = createEditorStore(base());

    run(store, rename('R1'));
    run(store, rename('R2')); // Same millisecond or nearby: merges
    undo(store);
    expect(store.getState().schema.name).toBe('Overview');
  });

  it('keeps unchanged parts of the schema by reference', () => {
    const { store } = setup();
    const before = store.getState().schema;

    run(store, rename('R1'));
    const after = store.getState().schema;

    expect(after).not.toBe(before);
    expect(after.nodes).toBe(before.nodes);
    expect(after.layout).toBe(before.layout);
  });

  it('exposes a frozen schema', () => {
    const { store } = setup();

    run(store, rename('R1'));
    expect(Object.isFrozen(store.getState().schema)).toBe(true);
  });
});
