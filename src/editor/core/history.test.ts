import { describe, expect, it } from 'vitest';
import type { ChangePatches, MergePolicy } from '@/common/types/editor/history';
import type { HistoryPatch } from '@/common/types/editor/history-patches';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { abcSchema } from '@/model/fixtures';
import { mergePolicy } from './commands';
import { createHistory } from './history';
import { createEditorStore } from './store';

const WINDOW = 1000;

const patch = (value: number): HistoryPatch => ({ op: 'replace', path: ['v'], value });
/** A change whose undo and redo patches are told apart by `n`. */
const change = (n: number): ChangePatches => ({ undo: [patch(-n)], redo: [patch(n)] });
const field = (name: string): MergePolicy => ({
  key: JSON.stringify(['node', 'a', name]),
  isGesture: false,
});
const drag = (id: string): MergePolicy => ({ key: JSON.stringify(['drag', id]), isGesture: true });

/** These tests predate the parts: they speak to the history through its schema part. */
function setup(limit = 200) {
  const h = createHistory({ limit, mergeWindow: WINDOW });

  return {
    record: (patches: ChangePatches, merge: MergePolicy | null, time: number) =>
      h.record({ patches: { schema: patches }, merge, time, scope: { kind: 'schema' } }),
    undo: () => h.undo()?.schema?.undo ?? null,
    redo: () => h.redo()?.schema?.redo ?? null,
    markSaved: () => h.markSaved('schema'),
    reset: () => h.reset(),
    get canUndo() {
      return h.canUndo;
    },
    get canRedo() {
      return h.canRedo;
    },
    get isDirty() {
      return h.isDirty;
    },
  };
}

describe('history: stacks', () => {
  it('starts empty and clean', () => {
    const h = setup();

    expect([h.canUndo, h.canRedo, h.isDirty]).toEqual([false, false, false]);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toBeNull();
  });

  it('record makes the state dirty and undoable; undo hands back the inverse patches', () => {
    const h = setup();

    h.record(change(1), null, 0);
    expect([h.canUndo, h.canRedo, h.isDirty]).toEqual([true, false, true]);
    expect(h.undo()).toEqual([patch(-1)]);
    expect([h.canUndo, h.canRedo, h.isDirty]).toEqual([false, true, false]);
    expect(h.redo()).toEqual([patch(1)]);
    expect([h.canUndo, h.canRedo, h.isDirty]).toEqual([true, false, true]);
  });

  it('undo and redo walk the entries in order', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.record(change(2), null, 0);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toEqual([patch(-1)]);
    expect(h.redo()).toEqual([patch(1)]);
    expect(h.redo()).toEqual([patch(2)]);
    expect(h.redo()).toBeNull();
  });

  it('a new change cuts off the redo branch', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.undo();
    h.record(change(2), null, 0);
    expect(h.canRedo).toBe(false);
    expect(h.redo()).toBeNull();
  });

  it('drops the oldest entry past the limit', () => {
    const h = setup(2);

    h.record(change(1), null, 0);
    h.record(change(2), null, 0);
    h.record(change(3), null, 0);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toBeNull();
  });
});

describe('history: saved state and stamps', () => {
  it('markSaved makes the current state clean; undo past it is dirty again', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.markSaved();
    expect(h.isDirty).toBe(false);
    h.undo();
    expect(h.isDirty).toBe(true);
    h.redo();
    expect(h.isDirty).toBe(false);
  });

  it('a saved state cut off by a new change never comes back as clean', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.markSaved();
    h.undo();
    h.record(change(2), null, 0); // replaces the saved branch
    expect(h.isDirty).toBe(true);
    h.undo();
    expect(h.isDirty).toBe(true); // the initial state is not the saved one either
  });

  it('a saved state evicted by the limit stays dirty to the end of the history', () => {
    const h = setup(1);

    h.record(change(1), null, 0);
    h.markSaved();
    h.record(change(2), null, 0);
    h.record(change(3), null, 0); // evicts the entry that led back to the saved state
    h.undo();
    expect(h.isDirty).toBe(true);
    expect(h.undo()).toBeNull();
    expect(h.isDirty).toBe(true);
  });

  it('markSaved closes the merge: the next change is a second entry, and undo from it is clean', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.markSaved();
    h.record(change(2), field('name'), 10); // markSaved closed the merge: a second entry
    h.undo();
    expect(h.isDirty).toBe(false);
  });

  it('a merge gives the entry a new end stamp: markSaved after it, undo, redo is clean again', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('name'), 10); // merged into the first entry
    h.markSaved();
    h.undo();
    expect(h.isDirty).toBe(true);
    h.redo();
    expect(h.isDirty).toBe(false);
  });

  it('a gesture merged after markSaved moves the end of its entry: redo lands on an unsaved state', () => {
    const h = setup();

    h.record(change(1), drag('g'), 0);
    h.markSaved(); // a gesture entry stays open across markSaved
    h.record(change(2), drag('g'), 10 * WINDOW); // merged: the entry now ends past the saved state
    h.undo();
    expect(h.isDirty).toBe(true);
    h.redo();
    expect(h.isDirty).toBe(true);
    h.markSaved();
    expect(h.isDirty).toBe(false);
  });

  it('reset forgets all entries; the new state is the saved one', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.undo();
    h.record(change(2), null, 0);
    h.reset();
    expect([h.canUndo, h.canRedo, h.isDirty]).toEqual([false, false, false]);
    expect(h.undo()).toBeNull();
  });

  it('after reset the old saved state cannot make a new state look clean', () => {
    const h = setup();

    h.record(change(1), null, 0);
    h.markSaved();
    h.reset();
    h.record(change(2), null, 0);
    h.undo();
    expect(h.isDirty).toBe(false); // back at the reset state, which is the saved one
    h.redo();
    expect(h.isDirty).toBe(true);
  });
});

describe('history: merging', () => {
  it('equal keys within the window share one entry; the later inverse runs first', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('name'), WINDOW);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
    expect(h.undo()).toBeNull();
    expect(h.redo()).toEqual([patch(1), patch(2)]);
  });

  it('the window counts from the last merged change, not from the first', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('name'), 900);
    h.record(change(3), field('name'), 1800);
    expect(h.undo()).toEqual([patch(-3), patch(-2), patch(-1)]);
  });

  it('a pause past the window starts a new entry', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('name'), WINDOW + 1);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toEqual([patch(-1)]);
  });

  it('different keys and a null policy never merge', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('description'), 1);
    h.record(change(3), null, 2);
    h.record(change(4), null, 3);
    expect(h.undo()).toEqual([patch(-4)]);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toEqual([patch(-1)]);
  });

  it('undo closes the merge target', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.record(change(2), field('name'), 1);
    h.undo();
    h.redo();
    h.record(change(3), field('name'), 2);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('an undo with nothing to undo does not touch the merge target', () => {
    const h = setup(1);

    h.record(change(1), field('name'), 0);
    h.undo();
    h.undo(); // empty
    h.redo();
    h.record(change(2), field('name'), 1);
    expect(h.undo()).toEqual([patch(-2)]);
  });

  it('markSaved closes a plain merge target', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.markSaved();
    h.record(change(2), field('name'), 1);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toEqual([patch(-1)]);
  });

  it('reset closes the merge target', () => {
    const h = setup();

    h.record(change(1), field('name'), 0);
    h.reset();
    h.record(change(2), field('name'), 1);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toBeNull();
  });
});

describe('history: gestures', () => {
  it('a gesture ignores the merge window', () => {
    const h = setup();

    h.record(change(1), drag('g1'), 0);
    h.record(change(2), drag('g1'), 10 * WINDOW);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
    expect(h.undo()).toBeNull();
  });

  it('a gesture entry survives markSaved, and the saved mark stays inside the gesture', () => {
    const h = setup();

    h.record(change(1), drag('g1'), 0);
    h.markSaved();
    expect(h.isDirty).toBe(false);
    h.record(change(2), drag('g1'), 1);
    expect(h.isDirty).toBe(true);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('another gesture or a non-gesture change closes the entry', () => {
    const h = setup();

    h.record(change(1), drag('g1'), 0);
    h.record(change(2), drag('g2'), 1);
    h.record(change(3), null, 2);
    h.record(change(4), drag('g2'), 3);
    expect(h.undo()).toEqual([patch(-4)]);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2)]);
    expect(h.undo()).toEqual([patch(-1)]);
  });

  it('undo closes a gesture', () => {
    const h = setup();

    h.record(change(1), drag('g1'), 0);
    h.undo();
    h.redo();
    h.record(change(2), drag('g1'), 1);
    expect(h.undo()).toEqual([patch(-2)]);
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
    const h = setup();
    const move: EditorCommand = { type: 'moveNodes', moves: [{ id: 'a', x: 1, y: 1 }] };

    h.record(change(1), mergePolicy(rename('A')), 0);
    h.record(change(2), mergePolicy(rename('AB')), 5);
    h.record(change(3), mergePolicy(move), 6);
    h.record(change(4), mergePolicy(move), 7);
    expect(h.undo()).toEqual([patch(-4)]);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
  });

  it('waypoints merge only inside one gesture of one edge', () => {
    const h = setup();

    h.record(change(1), mergePolicy(waypoints('e1'), { gesture: 'g1' }), 0);
    h.record(change(2), mergePolicy(waypoints('e1'), { gesture: 'g1' }), 5 * WINDOW);
    h.record(change(3), mergePolicy(waypoints('e2'), { gesture: 'g1' }), 5 * WINDOW + 1);
    h.record(change(4), mergePolicy(waypoints('e2')), 5 * WINDOW + 2);
    h.record(change(5), mergePolicy(waypoints('e2')), 5 * WINDOW + 3);
    expect(h.undo()).toEqual([patch(-5)]);
    expect(h.undo()).toEqual([patch(-4)]);
    expect(h.undo()).toEqual([patch(-3)]);
    expect(h.undo()).toEqual([patch(-2), patch(-1)]);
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
    const h = createHistory({ limit, mergeWindow: WINDOW });

    return {
      h,
      reverse: (time = 0) => h.record({ patches: both, merge: null, time, scope: reversal }),
      edit: (time = 0) =>
        h.record({ patches: { schema: change(3) }, merge: null, time, scope: plain }),
      saveBoth: () => {
        h.markSaved('schema');
        h.markSaved('contracts');
      },
    };
  }

  it('nothing is linked in a history without a reversal', () => {
    const { h, edit } = linked();

    edit();
    expect([h.hasLinkedStep('schema'), h.hasLinkedStep('contracts'), h.hasHalfSavedLink()]).toEqual(
      [false, false, false],
    );
  });

  it('a reversal is linked for both parts until each part is saved', () => {
    const { h, reverse } = linked();

    reverse();
    expect([h.hasLinkedStep('schema'), h.hasLinkedStep('contracts')]).toEqual([true, true]);
    h.markSaved('schema');
    expect([h.hasLinkedStep('schema'), h.hasLinkedStep('contracts')]).toEqual([false, true]);
    h.markSaved('contracts');
    expect(h.hasLinkedStep('contracts')).toBe(false);
  });

  it('an undo to the saved state clears it, an undo past the saved one raises it, a redo returns', () => {
    const { h, reverse, saveBoth } = linked();

    reverse();
    h.undo();
    expect(h.hasLinkedStep('schema')).toBe(false);
    h.redo();
    expect(h.hasLinkedStep('schema')).toBe(true);
    saveBoth();
    expect(h.hasLinkedStep('schema')).toBe(false);
    h.undo();
    expect([h.hasLinkedStep('schema'), h.hasLinkedStep('contracts')]).toEqual([true, true]);
  });

  it('a step after the saved reversal is not linked', () => {
    const { h, reverse, edit, saveBoth } = linked();

    reverse();
    saveBoth();
    edit();
    expect(h.hasLinkedStep('schema')).toBe(false);
  });

  it('is told by the entry, not by the stack: an evicted reversal still counts until the part is saved', () => {
    const { h, reverse, edit, saveBoth } = linked(2);

    reverse();
    edit();
    edit();
    edit();
    expect(h.hasLinkedStep('schema')).toBe(true);
    saveBoth();
    expect(h.hasLinkedStep('schema')).toBe(false);
  });

  it('is told by the entry, not by the stack: a reversal cut off by a new change still counts', () => {
    const { h, reverse, edit } = linked();

    reverse();
    h.markSaved('contracts');
    h.undo();
    edit();
    expect(h.hasLinkedStep('contracts')).toBe(true);
    expect(h.hasHalfSavedLink()).toBe(true);
    h.markSaved('contracts');
    expect([h.hasLinkedStep('contracts'), h.hasHalfSavedLink()]).toEqual([false, false]);
  });

  it('half saved: the contracts after the step, the schema before it; both saved or undone is not', () => {
    const { h, reverse } = linked();

    reverse();
    h.markSaved('contracts');
    expect(h.hasHalfSavedLink()).toBe(true);
    h.markSaved('schema');
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: the schema after the step, the contracts before it, is it too (either side)', () => {
    const { h, reverse } = linked();

    reverse();
    h.markSaved('schema');
    expect(h.hasHalfSavedLink()).toBe(true);
    h.markSaved('contracts');
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a saved reversal undone, then one part saved, the other not, is it; both saved is not', () => {
    const { h, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    h.undo();
    expect(h.hasHalfSavedLink()).toBe(false);
    h.markSaved('contracts');
    expect(h.hasHalfSavedLink()).toBe(true);
    h.markSaved('schema');
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a reversal, save, undo, save is not it at any point where both parts are saved', () => {
    const { h, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    expect(h.hasHalfSavedLink()).toBe(false);
    h.undo();
    saveBoth();
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: a step of the schema alone (no contracts records) is never it', () => {
    const { h, edit } = linked();

    h.record({ patches: { schema: change(1) }, merge: null, time: 0, scope: plain });
    h.markSaved('schema');
    expect(h.hasHalfSavedLink()).toBe(false);
    edit();
    h.undo();
    h.markSaved('schema');
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('half saved: the disk moved by markLinkedWritten counts in either direction', () => {
    const { h, reverse, saveBoth } = linked();

    reverse();
    saveBoth();
    h.undo();
    h.markLinkedWritten('contracts', h.linkedMark());
    expect(h.hasHalfSavedLink()).toBe(true);
    h.markLinkedWritten('schema', h.linkedMark());
    expect(h.hasHalfSavedLink()).toBe(false);
  });

  it('reset forgets both', () => {
    const { h, reverse } = linked();

    reverse();
    h.markSaved('contracts');
    h.reset();
    expect([h.hasLinkedStep('schema'), h.hasLinkedStep('contracts'), h.hasHalfSavedLink()]).toEqual(
      [false, false, false],
    );
  });

  it('a reversal (no merge policy) neither takes the entry before it nor is taken by the one after it', () => {
    const h = createHistory({ limit: 200, mergeWindow: WINDOW });

    h.record({ patches: { schema: change(1) }, merge: field('x'), time: 0, scope: plain });
    h.record({ patches: both, merge: null, time: 1, scope: reversal });
    h.record({ patches: { schema: change(3) }, merge: field('x'), time: 2, scope: plain });
    expect(h.steps('schema')).toBe(3);
    expect(h.steps('contracts')).toBe(1);
  });
});
