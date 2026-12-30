import { describe, expect, it } from 'vitest';
import type { ChangePatches, MergePolicy } from '@/common/types/editor/history';
import type { HistoryPatch } from '@/common/types/editor/history-patches';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { abcSchema } from '@/model/fixtures';
import { mergePolicy } from './commands';
import { createHistory } from './history';
import { createEditorStore } from './store';

const WINDOW = 1000;

function patch(value: number): HistoryPatch {
  return { op: 'replace', path: ['v'], value };
}

/** A change whose undo and redo patches are told apart by `value`. */
function change(value: number): ChangePatches {
  return { undo: [patch(-value)], redo: [patch(value)] };
}

function field(name: string): MergePolicy {
  return {
    key: JSON.stringify(['node', 'a', name]),
    isGesture: false,
  };
}

function drag(id: string): MergePolicy {
  return { key: JSON.stringify(['drag', id]), isGesture: true };
}

/** These tests predate the parts: they speak to the history through its schema part. */
function setup(limit = 200) {
  const history = createHistory({ limit, mergeWindow: WINDOW });

  return {
    record: (patches: ChangePatches, merge: MergePolicy | null, time: number) =>
      history.record({ patches: { schema: patches }, merge, time, scope: { kind: 'schema' } }),
    undo: () => history.undo()?.schema?.undo ?? null,
    redo: () => history.redo()?.schema?.redo ?? null,
    markSaved: () => history.markSaved('schema'),
    reset: () => history.reset(),
    get canUndo() {
      return history.canUndo;
    },
    get canRedo() {
      return history.canRedo;
    },
    get isDirty() {
      return history.isDirty;
    },
  };
}

describe('history: stacks', () => {
  it('starts empty and clean', () => {
    const history = setup();

    expect([history.canUndo, history.canRedo, history.isDirty]).toEqual([false, false, false]);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toBeNull();
  });

  it('record makes the state dirty and undoable; undo hands back the inverse patches', () => {
    const history = setup();

    history.record(change(1), null, 0);
    expect([history.canUndo, history.canRedo, history.isDirty]).toEqual([true, false, true]);
    expect(history.undo()).toEqual([patch(-1)]);
    expect([history.canUndo, history.canRedo, history.isDirty]).toEqual([false, true, false]);
    expect(history.redo()).toEqual([patch(1)]);
    expect([history.canUndo, history.canRedo, history.isDirty]).toEqual([true, false, true]);
  });

  it('undo and redo walk the entries in order', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.record(change(2), null, 0);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toEqual([patch(-1)]);
    expect(history.redo()).toEqual([patch(1)]);
    expect(history.redo()).toEqual([patch(2)]);
    expect(history.redo()).toBeNull();
  });

  it('a new change cuts off the redo branch', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.undo();
    history.record(change(2), null, 0);
    expect(history.canRedo).toBe(false);
    expect(history.redo()).toBeNull();
  });

  it('drops the oldest entry past the limit', () => {
    const history = setup(2);

    history.record(change(1), null, 0);
    history.record(change(2), null, 0);
    history.record(change(3), null, 0);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toBeNull();
  });
});

describe('history: saved state and stamps', () => {
  it('markSaved makes the current state clean; undo past it is dirty again', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.markSaved();
    expect(history.isDirty).toBe(false);
    history.undo();
    expect(history.isDirty).toBe(true);
    history.redo();
    expect(history.isDirty).toBe(false);
  });

  it('a saved state cut off by a new change never comes back as clean', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.markSaved();
    history.undo();
    history.record(change(2), null, 0); // Replaces the saved branch
    expect(history.isDirty).toBe(true);
    history.undo();
    expect(history.isDirty).toBe(true); // The initial state is not the saved one either
  });

  it('a saved state evicted by the limit stays dirty to the end of the history', () => {
    const history = setup(1);

    history.record(change(1), null, 0);
    history.markSaved();
    history.record(change(2), null, 0);
    history.record(change(3), null, 0); // Evicts the entry that led back to the saved state
    history.undo();
    expect(history.isDirty).toBe(true);
    expect(history.undo()).toBeNull();
    expect(history.isDirty).toBe(true);
  });

  it('markSaved closes the merge: the next change is a second entry, and undo from it is clean', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.markSaved();
    history.record(change(2), field('name'), 10); // `markSaved` closed the merge: a second entry
    history.undo();
    expect(history.isDirty).toBe(false);
  });

  it('a merge gives the entry a new end stamp: markSaved after it, undo, redo is clean again', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('name'), 10); // Merged into the first entry
    history.markSaved();
    history.undo();
    expect(history.isDirty).toBe(true);
    history.redo();
    expect(history.isDirty).toBe(false);
  });

  it('a gesture merged after markSaved moves the end of its entry: redo lands on an unsaved state', () => {
    const history = setup();

    history.record(change(1), drag('g'), 0);
    history.markSaved(); // A gesture entry stays open across markSaved
    history.record(change(2), drag('g'), 10 * WINDOW); // Merged: the entry now ends past the saved state
    history.undo();
    expect(history.isDirty).toBe(true);
    history.redo();
    expect(history.isDirty).toBe(true);
    history.markSaved();
    expect(history.isDirty).toBe(false);
  });

  it('reset forgets all entries; the new state is the saved one', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.undo();
    history.record(change(2), null, 0);
    history.reset();
    expect([history.canUndo, history.canRedo, history.isDirty]).toEqual([false, false, false]);
    expect(history.undo()).toBeNull();
  });

  it('after reset the old saved state cannot make a new state look clean', () => {
    const history = setup();

    history.record(change(1), null, 0);
    history.markSaved();
    history.reset();
    history.record(change(2), null, 0);
    history.undo();
    expect(history.isDirty).toBe(false); // Back at the reset state, which is the saved one
    history.redo();
    expect(history.isDirty).toBe(true);
  });
});

describe('history: merging', () => {
  it('equal keys within the window share one entry; the later inverse runs first', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('name'), WINDOW);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
    expect(history.undo()).toBeNull();
    expect(history.redo()).toEqual([patch(1), patch(2)]);
  });

  it('the window counts from the last merged change, not from the first', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('name'), 900);
    history.record(change(3), field('name'), 1800);
    expect(history.undo()).toEqual([patch(-3), patch(-2), patch(-1)]);
  });

  it('a pause past the window starts a new entry', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('name'), WINDOW + 1);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toEqual([patch(-1)]);
  });

  it('different keys and a null policy never merge', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('description'), 1);
    history.record(change(3), null, 2);
    history.record(change(4), null, 3);
    expect(history.undo()).toEqual([patch(-4)]);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toEqual([patch(-1)]);
  });

  it('undo closes the merge target', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.record(change(2), field('name'), 1);
    history.undo();
    history.redo();
    history.record(change(3), field('name'), 2);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('an undo with nothing to undo does not touch the merge target', () => {
    const history = setup(1);

    history.record(change(1), field('name'), 0);
    history.undo();
    history.undo(); // Empty
    history.redo();
    history.record(change(2), field('name'), 1);
    expect(history.undo()).toEqual([patch(-2)]);
  });

  it('markSaved closes a plain merge target', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.markSaved();
    history.record(change(2), field('name'), 1);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toEqual([patch(-1)]);
  });

  it('reset closes the merge target', () => {
    const history = setup();

    history.record(change(1), field('name'), 0);
    history.reset();
    history.record(change(2), field('name'), 1);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toBeNull();
  });
});

describe('history: gestures', () => {
  it('a gesture ignores the merge window', () => {
    const history = setup();

    history.record(change(1), drag('g1'), 0);
    history.record(change(2), drag('g1'), 10 * WINDOW);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
    expect(history.undo()).toBeNull();
  });

  it('a gesture entry survives markSaved, and the saved mark stays inside the gesture', () => {
    const history = setup();

    history.record(change(1), drag('g1'), 0);
    history.markSaved();
    expect(history.isDirty).toBe(false);
    history.record(change(2), drag('g1'), 1);
    expect(history.isDirty).toBe(true);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('another gesture or a non-gesture change closes the entry', () => {
    const history = setup();

    history.record(change(1), drag('g1'), 0);
    history.record(change(2), drag('g2'), 1);
    history.record(change(3), null, 2);
    history.record(change(4), drag('g2'), 3);
    expect(history.undo()).toEqual([patch(-4)]);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2)]);
    expect(history.undo()).toEqual([patch(-1)]);
  });

  it('undo closes a gesture', () => {
    const history = setup();

    history.record(change(1), drag('g1'), 0);
    history.undo();
    history.redo();
    history.record(change(2), drag('g1'), 1);
    expect(history.undo()).toEqual([patch(-2)]);
  });
});

describe('history with mergePolicy', () => {
  const rename = (name: string): EditorCommand => ({ type: 'renameSchema', name });
  const waypoints = (id: string): EditorCommand => ({
    type: 'setEdgeWaypoints',
    id,
    waypoints: [{ x: 1, y: 2 }],
  });

  it('two renames in a row merge, a keyboard-less move does not', () => {
    const history = setup();
    const move: EditorCommand = { type: 'moveNodes', moves: [{ id: 'a', x: 1, y: 1 }] };

    history.record(change(1), mergePolicy(rename('A')), 0);
    history.record(change(2), mergePolicy(rename('AB')), 5);
    history.record(change(3), mergePolicy(move), 6);
    history.record(change(4), mergePolicy(move), 7);
    expect(history.undo()).toEqual([patch(-4)]);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('waypoints merge only inside one gesture of one edge', () => {
    const history = setup();

    history.record(change(1), mergePolicy(waypoints('e1'), { gesture: 'g1' }), 0);
    history.record(change(2), mergePolicy(waypoints('e1'), { gesture: 'g1' }), 5 * WINDOW);
    history.record(change(3), mergePolicy(waypoints('e2'), { gesture: 'g1' }), 5 * WINDOW + 1);
    history.record(change(4), mergePolicy(waypoints('e2')), 5 * WINDOW + 2);
    history.record(change(5), mergePolicy(waypoints('e2')), 5 * WINDOW + 3);
    expect(history.undo()).toEqual([patch(-5)]);
    expect(history.undo()).toEqual([patch(-4)]);
    expect(history.undo()).toEqual([patch(-3)]);
    expect(history.undo()).toEqual([patch(-2), patch(-1)]);
  });
});

describe('store schemaEpoch', () => {
  const rename: EditorCommand = { type: 'renameSchema', name: 'Renamed' };

  it('starts at 0 and grows by one on every replaceSchema, also for the same schema', () => {
    const store = createEditorStore(abcSchema());

    expect(store.getState().schemaEpoch).toBe(0);
    store.getState().replaceSchema(abcSchema());
    expect(store.getState().schemaEpoch).toBe(1);
    store.getState().replaceSchema(abcSchema());
    expect(store.getState().schemaEpoch).toBe(2);
  });

  it('does not move on dispatch, undo, redo, select or markSaved', () => {
    const store = createEditorStore(abcSchema());

    store.getState().replaceSchema(abcSchema());
    expect(store.getState().schemaEpoch).toBe(1);
    store.getState().dispatch(rename);
    store.getState().undo();
    store.getState().redo();
    store.getState().select({ nodes: ['a'], edges: [] });
    store.getState().markSaved();
    store.getState().dispatch({ type: 'removeNodes', ids: ['missing-id'] });
    expect(store.getState().schemaEpoch).toBe(1);
  });

  it('replaceSchema still resets history, selection and the dirty flag', () => {
    const store = createEditorStore(abcSchema());

    store.getState().dispatch(rename);
    store.getState().select({ nodes: ['a'], edges: [] });
    store.getState().replaceSchema(abcSchema());
    const state = store.getState();

    expect([state.canUndo, state.canRedo, state.isDirty]).toEqual([false, false, false]);
    expect(state.selection).toEqual({ nodes: [], edges: [] });
  });
});

describe('history: linked (reversal) entries', () => {
  const both = { schema: change(1), contracts: change(2) };
  const reversal = { kind: 'reversal', edges: ['e'] } as const;
  const plain = { kind: 'schema' } as const;

  function linked(limit = 200) {
    const history = createHistory({ limit, mergeWindow: WINDOW });

    return {
      history,
      reverse: (time = 0) => history.record({ patches: both, merge: null, time, scope: reversal }),
      edit: (time = 0) =>
        history.record({ patches: { schema: change(3) }, merge: null, time, scope: plain }),
      saveBoth: () => {
        history.markSaved('schema');
        history.markSaved('contracts');
      },
    };
  }

  it('nothing is linked in a history without a reversal', () => {
    const { history, edit } = linked();

    edit();
    expect([
      history.hasLinkedStep('schema'),
      history.hasLinkedStep('contracts'),
      history.hasHalfSavedLink(),
    ]).toEqual([false, false, false]);
  });

  it('a reversal is linked for both parts until each part is saved', () => {
    const { history, reverse } = linked();

    reverse();
    expect([history.hasLinkedStep('schema'), history.hasLinkedStep('contracts')]).toEqual([
      true,
      true,
    ]);
    history.markSaved('schema');
    expect([history.hasLinkedStep('schema'), history.hasLinkedStep('contracts')]).toEqual([
      false,
      true,
    ]);
    history.markSaved('contracts');
    expect(history.hasLinkedStep('contracts')).toBe(false);
  });

  it('an undo to the saved state clears it, an undo past the saved one raises it, a redo returns', () => {
    const { history, reverse, saveBoth } = linked();

    reverse();
    history.undo();
    expect(history.hasLinkedStep('schema')).toBe(false);
    history.redo();
    expect(history.hasLinkedStep('schema')).toBe(true);
    saveBoth();
    expect(history.hasLinkedStep('schema')).toBe(false);
    history.undo();
    expect([history.hasLinkedStep('schema'), history.hasLinkedStep('contracts')]).toEqual([
      true,
      true,
    ]);
  });

  it('a step after the saved reversal is not linked', () => {
    const { history, reverse, edit, saveBoth } = linked();

    reverse();
    saveBoth();
    edit();
    expect(history.hasLinkedStep('schema')).toBe(false);
  });

  it('is told by the entry, not by the stack: an evicted reversal still counts until the part is saved', () => {
    const { history, reverse, edit, saveBoth } = linked(2);

    reverse();
    edit();
    edit();
    edit();
    expect(history.hasLinkedStep('schema')).toBe(true);
    saveBoth();
    expect(history.hasLinkedStep('schema')).toBe(false);
  });

  it('is told by the entry, not by the stack: a reversal cut off by a new change still counts', () => {
    const { history, reverse, edit } = linked();

    reverse();
    history.markSaved('contracts');
    history.undo();
    edit();
    expect(history.hasLinkedStep('contracts')).toBe(true);
    expect(history.hasHalfSavedLink()).toBe(true);
    history.markSaved('contracts');
    expect([history.hasLinkedStep('contracts'), history.hasHalfSavedLink()]).toEqual([
      false,
      false,
    ]);
  });

  it('half saved: the contracts after the step, the schema before it; both saved or undone is not', () => {
    const { history, reverse } = linked();

    reverse();
    history.markSaved('contracts');
    expect(history.hasHalfSavedLink()).toBe(true);
    history.markSaved('schema');
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: the schema after the step, the contracts before it, is it too (either side)', () => {
    const { history, reverse } = linked();

    reverse();
    history.markSaved('schema');
    expect(history.hasHalfSavedLink()).toBe(true);
    history.markSaved('contracts');
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a saved reversal undone, then one part saved, the other not, is it; both saved is not', () => {
    const { history, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    history.undo();
    expect(history.hasHalfSavedLink()).toBe(false);
    history.markSaved('contracts');
    expect(history.hasHalfSavedLink()).toBe(true);
    history.markSaved('schema');
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a reversal, save, undo, save is not it at any point where both parts are saved', () => {
    const { history, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    expect(history.hasHalfSavedLink()).toBe(false);
    history.undo();
    saveBoth();
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a step of the schema alone (no contracts records) is never it', () => {
    const { history, edit } = linked();

    history.record({ patches: { schema: change(1) }, merge: null, time: 0, scope: plain });
    history.markSaved('schema');
    expect(history.hasHalfSavedLink()).toBe(false);
    edit();
    history.undo();
    history.markSaved('schema');
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: the disk moved by markLinkedWritten counts in either direction', () => {
    const { history, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    history.undo();
    history.markLinkedWritten('contracts', history.linkedMark());
    expect(history.hasHalfSavedLink()).toBe(true);
    history.markLinkedWritten('schema', history.linkedMark());
    expect(history.hasHalfSavedLink()).toBe(false);
  });

  it('reset forgets both', () => {
    const { history, reverse } = linked();

    reverse();
    history.markSaved('contracts');
    history.reset();
    expect([
      history.hasLinkedStep('schema'),
      history.hasLinkedStep('contracts'),
      history.hasHalfSavedLink(),
    ]).toEqual([false, false, false]);
  });

  it('a reversal (no merge policy) neither takes the entry before it nor is taken by the one after it', () => {
    const history = createHistory({ limit: 200, mergeWindow: WINDOW });

    history.record({ patches: { schema: change(1) }, merge: field('x'), time: 0, scope: plain });
    history.record({ patches: both, merge: null, time: 1, scope: reversal });
    history.record({ patches: { schema: change(3) }, merge: field('x'), time: 2, scope: plain });
    expect(history.steps('schema')).toBe(3);
    expect(history.steps('contracts')).toBe(1);
  });
});
