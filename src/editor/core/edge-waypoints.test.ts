import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { ModelError } from '@/model/ops';
import { MERGE_WINDOW_MS, createEditorStore } from './store';
import { createClock } from './test-support';
import { base, rename, run, undo, redo } from './testing/store-steps';

/** From the redone drag: dirty off the saved state, clean on it. */
function expectDirtyFollowsSave(store: EditorStore) {
  undo(store);
  expect(store.getState().isDirty).toBe(true);
  redo(store);
  store.getState().markSaved();
  expect(store.getState().isDirty).toBe(false);
  undo(store);
  expect(store.getState().isDirty).toBe(true);
  redo(store);
  expect(store.getState().isDirty).toBe(false);
}

describe('edge waypoints', () => {
  // `e1` has no layout entry at all, `e2` has one point, `e3` has an entry with no points
  const buildSchema = (): SchemaFile => {
    const schema = base();

    schema.layout.edges = { e2: { waypoints: [{ x: 9, y: 9 }] }, e3: { waypoints: [] } };

    return schema;
  };

  function start() {
    const clock = createClock();

    return { store: createEditorStore(buildSchema(), { now: clock.now }), clock };
  }

  const waypointsCommand = (id: string, ...xs: number[]): EditorCommand => ({
    type: 'setEdgeWaypoints',
    id,
    waypoints: xs.map((x) => ({ x, y: x + 1 })),
  });
  const drag = (store: EditorStore, gesture: string, command: EditorCommand) =>
    expect(store.getState().dispatch(command, { gesture })).toEqual({ ok: true });
  const layoutEdges = (store: EditorStore) => store.getState().schema.layout.edges;
  const points = (store: EditorStore, id: string) => layoutEdges(store)[id]?.waypoints;
  const steps = (store: EditorStore) => {
    let count = 0;

    while (store.getState().canUndo) {
      undo(store);
      count++;
    }

    return count;
  };

  describe('as a command', () => {
    it('adds, moves and removes a bend point, each as one history entry', () => {
      const { store, clock } = start();

      run(store, waypointsCommand('e1', 10));
      clock.advance(10);
      run(store, waypointsCommand('e1', 10, 20));
      clock.advance(10);
      run(store, waypointsCommand('e1', 15, 20));
      clock.advance(10);
      run(store, waypointsCommand('e1', 15));
      expect(points(store, 'e1')).toEqual([{ x: 15, y: 16 }]);
      undo(store);
      expect(points(store, 'e1')).toEqual([
        { x: 15, y: 16 },
        { x: 20, y: 21 },
      ]);
      undo(store);
      expect(points(store, 'e1')).toEqual([
        { x: 10, y: 11 },
        { x: 20, y: 21 },
      ]);
      undo(store);
      expect(points(store, 'e1')).toEqual([{ x: 10, y: 11 }]);
      undo(store);
      expect(store.getState().canUndo).toBe(false);
      expect('e1' in layoutEdges(store)).toBe(false);
      redo(store);
      redo(store);
      redo(store);
      redo(store);
      expect(points(store, 'e1')).toEqual([{ x: 15, y: 16 }]);
      expect(store.getState().canRedo).toBe(false);
    });

    it('removing the last bend point leaves waypoints: [] and undo brings the point back', () => {
      const { store } = start();

      run(store, waypointsCommand('e2'));
      expect(points(store, 'e2')).toEqual([]);
      undo(store);
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
    });

    it('two commands without a gesture in a row are two entries', () => {
      const { store, clock } = start();

      run(store, waypointsCommand('e1', 1));
      clock.advance(10);
      run(store, waypointsCommand('e1', 2));
      expect(steps(store)).toBe(2);
    });

    it('an empty list for an edge without an entry creates no entry and no history entry', () => {
      const { store } = start();
      const before = store.getState().schema;

      run(store, waypointsCommand('e1'));
      expect(store.getState().schema).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().isDirty).toBe(false);
    });

    it('the same points make no history entry and do not mark the document changed', () => {
      const { store } = start();
      const before = store.getState().schema;

      run(store, waypointsCommand('e2')); // Different: one point -> none
      undo(store);
      store.getState().markSaved();
      const saved = store.getState().schema;

      run(store, { type: 'setEdgeWaypoints', id: 'e2', waypoints: [{ x: 9, y: 9 }] });
      run(store, waypointsCommand('e3')); // An entry with no points -> no points
      run(store, waypointsCommand('e1')); // No entry -> no points
      expect(store.getState().schema).toBe(saved);
      expect(store.getState().schema).toEqual(before);
      expect(store.getState().isDirty).toBe(false);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().canRedo).toBe(true);
    });

    it('different points, in count, order or one coordinate, make an entry', () => {
      const { store, clock } = start();
      const cases: EditorCommand[] = [
        { type: 'setEdgeWaypoints', id: 'e2', waypoints: [{ x: 9, y: 10 }] },
        { type: 'setEdgeWaypoints', id: 'e2', waypoints: [{ x: 10, y: 10 }] },
        {
          type: 'setEdgeWaypoints',
          id: 'e2',
          waypoints: [
            { x: 10, y: 10 },
            { x: 9, y: 9 },
          ],
        },
        {
          type: 'setEdgeWaypoints',
          id: 'e2',
          waypoints: [
            { x: 9, y: 9 },
            { x: 10, y: 10 },
          ],
        },
        waypointsCommand('e3', 1),
      ];

      for (const command of cases) {
        run(store, command);
        clock.advance(10);
      }

      expect(store.getState().isDirty).toBe(true);
      expect(steps(store)).toBe(cases.length);
    });

    it('a repeat of the same points inside a gesture adds nothing and does not end the gesture', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(steps(store)).toBe(1);
      expect('e1' in layoutEdges(store)).toBe(false);
    });

    it('an unknown edge with the same points is still an error', () => {
      const { store } = start();

      expect(store.getState().dispatch(waypointsCommand('ghost'))).toMatchObject({
        ok: false,
        error: { code: 'not_found' },
      });
    });

    it('a gesture mark on the other commands changes nothing', () => {
      const { store, clock } = start();

      drag(store, 'g', rename('R1'));
      clock.advance(10);
      drag(store, 'g', rename('R2'));
      expect(steps(store)).toBe(1); // Merged as a rename, not because of the gesture
    });
  });

  describe('one drag', () => {
    it('is one entry: undo goes back to no entry in the layout, redo to the last point', () => {
      const { store, clock } = start();

      for (let i = 1; i <= 20; i++) {
        drag(store, 'g1', waypointsCommand('e1', i, 2 * i));
        clock.advance(16);
      }

      expect(points(store, 'e1')).toHaveLength(2);
      undo(store);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().schema).toEqual(buildSchema());
      expect('e1' in layoutEdges(store)).toBe(false);
      redo(store);
      expect(points(store, 'e1')).toEqual([
        { x: 20, y: 21 },
        { x: 40, y: 41 },
      ]);
      expect(store.getState().canRedo).toBe(false);
      undo(store);
      expect(store.getState().schema).toEqual(buildSchema());
    });

    it('goes back to waypoints: [] and to the old points, as they were before the drag', () => {
      const { store, clock } = start();

      for (let i = 1; i <= 5; i++) {
        drag(store, 'g1', waypointsCommand('e3', i));
        clock.advance(16);
      }

      for (let i = 1; i <= 5; i++) {
        drag(store, 'g2', waypointsCommand('e2', 100 + i));
        clock.advance(16);
      }

      expect(steps(store)).toBe(2);
      expect(store.getState().schema).toEqual(buildSchema());
      expect(points(store, 'e3')).toEqual([]);
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
    });

    it('can end with every point removed: undo restores the points, redo gives waypoints: []', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e2', 1, 2));
      clock.advance(16);
      drag(store, 'g', waypointsCommand('e2', 1));
      clock.advance(16);
      drag(store, 'g', waypointsCommand('e2'));
      expect(points(store, 'e2')).toEqual([]);
      undo(store);
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
      redo(store);
      expect(points(store, 'e2')).toEqual([]);
    });

    it('keeps a long drag in one entry as long as no pause exceeds the window', () => {
      const { store, clock } = start();

      for (let i = 1; i <= 100; i++) {
        drag(store, 'g', waypointsCommand('e1', i));
        clock.advance(MERGE_WINDOW_MS - 100);
      }

      expect(steps(store)).toBe(1);
      expect('e1' in layoutEdges(store)).toBe(false);
    });

    it('keeps one entry across a pause longer than the window inside the gesture', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(MERGE_WINDOW_MS);
      drag(store, 'g', waypointsCommand('e1', 2));
      clock.advance(MERGE_WINDOW_MS + 1);
      drag(store, 'g', waypointsCommand('e1', 3));
      clock.advance(60 * MERGE_WINDOW_MS);
      drag(store, 'g', waypointsCommand('e1', 4));
      expect(points(store, 'e1')).toEqual([{ x: 4, y: 5 }]);
      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      expect(store.getState().canUndo).toBe(false);
      redo(store);
      expect(points(store, 'e1')).toEqual([{ x: 4, y: 5 }]);
      expect(store.getState().canRedo).toBe(false);
    });

    it('a new gesture after a long pause, or right after the old one, is a new entry', () => {
      const { store, clock } = start();

      drag(store, 'g1', waypointsCommand('e1', 1));
      clock.advance(10 * MERGE_WINDOW_MS);
      drag(store, 'g2', waypointsCommand('e1', 2));
      clock.advance(10 * MERGE_WINDOW_MS);
      drag(store, 'g2', waypointsCommand('e1', 3));
      expect(steps(store)).toBe(2);
    });

    it('a long pause does not let a gesture merge across another command', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10 * MERGE_WINDOW_MS);
      run(store, rename('R1'));
      clock.advance(10 * MERGE_WINDOW_MS);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(steps(store)).toBe(3);
    });

    it('does not change the window of the text edits and of the keyboard moves', () => {
      const { store, clock } = start();

      run(store, rename('R1'));
      clock.advance(MERGE_WINDOW_MS);
      run(store, rename('R2'));
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, rename('R3'));
      expect(steps(store)).toBe(2);
      const key = { isFromKeyboard: true };
      const at = (x: number): EditorCommand => ({
        type: 'moveNodes',
        moves: [{ id: 'a', x, y: 0 }],
      });

      store.getState().dispatch(at(10), key);
      clock.advance(MERGE_WINDOW_MS);
      store.getState().dispatch(at(20), key);
      clock.advance(MERGE_WINDOW_MS + 1);
      store.getState().dispatch(at(30), key);
      expect(steps(store)).toBe(2);
    });

    it('marks the document unsaved, and clean again after the one undo', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      expect(store.getState().isDirty).toBe(false);
    });
  });

  describe('separate drags', () => {
    it('two gestures in a row on the same edge are two entries, also within the window', () => {
      const { store, clock } = start();

      drag(store, 'g1', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g1', waypointsCommand('e1', 2));
      clock.advance(10);
      drag(store, 'g2', waypointsCommand('e1', 3));
      clock.advance(10);
      drag(store, 'g2', waypointsCommand('e1', 4));
      undo(store);
      expect(points(store, 'e1')).toEqual([{ x: 2, y: 3 }]);
      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      expect(store.getState().canUndo).toBe(false);
    });

    it('one gesture id on two edges does not merge across the edges', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e3', 2));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 4));
      expect(steps(store)).toBe(3);
      expect(store.getState().schema).toEqual(buildSchema());
    });

    it('a command without a gesture neither joins a drag nor takes the next event of it', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      run(store, waypointsCommand('e1', 2));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      expect(steps(store)).toBe(3);
    });
  });

  describe('with other commands', () => {
    const nodeMove: EditorCommand = { type: 'moveNodes', moves: [{ id: 'a', x: 50, y: 50 }] };

    it('does not merge across a node move, within the window, and loses no entry', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      run(store, nodeMove);
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      undo(store);
      expect(points(store, 'e1')).toEqual([{ x: 1, y: 2 }]);
      expect(store.getState().schema.layout.nodes.a).toEqual({ x: 50, y: 50 });
      undo(store);
      expect(store.getState().schema.layout.nodes.a).toEqual({ x: 1, y: 2 });
      expect(points(store, 'e1')).toEqual([{ x: 1, y: 2 }]);
      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      expect(store.getState().canUndo).toBe(false);
    });

    it('does not merge across an edit of the edge label, and the label edit stays its own entry', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e2', 1));
      clock.advance(10);
      run(store, { type: 'updateEdge', id: 'e2', patch: { name: 'New' } });
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e2', 2));
      expect(steps(store)).toBe(3);
      expect(store.getState().schema).toEqual(buildSchema());
    });

    it('does not let a label edit merge into a drag, and keeps both edits in order', () => {
      const { store, clock } = start();

      run(store, { type: 'updateEdge', id: 'e2', patch: { name: 'New' } });
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e2', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e2', 2));
      undo(store);
      expect(store.getState().schema.edges[1]?.name).toBe('New');
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
      undo(store);
      expect(store.getState().schema.edges[1]?.name).toBe('Q');
    });

    it('undo of a removed edge brings back its waypoints, also those set by a drag', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1, 2));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3, 4));
      clock.advance(10);
      const withPoints = store.getState().schema;

      run(store, { type: 'removeEdges', ids: ['e1', 'e2'] });
      expect('e1' in layoutEdges(store)).toBe(false);
      expect('e2' in layoutEdges(store)).toBe(false);
      undo(store);
      expect(store.getState().schema).toEqual(withPoints);
      expect(points(store, 'e1')).toEqual([
        { x: 3, y: 4 },
        { x: 4, y: 5 },
      ]);
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
    });

    it('a drag of an edge that was just removed is an error and changes nothing', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      run(store, { type: 'removeEdges', ids: ['e1'] });
      const after = store.getState().schema;
      const result = store.getState().dispatch(waypointsCommand('e1', 2), { gesture: 'g' });

      expect(result).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(store.getState().schema).toBe(after);
      expect(steps(store)).toBe(2);
    });

    it('does not merge across undo or redo, even with the same gesture id', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      undo(store);
      drag(store, 'g', waypointsCommand('e1', 2));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      expect(store.getState().canUndo).toBe(false);
      redo(store);
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 4));
      undo(store);
      expect(points(store, 'e1')).toEqual([{ x: 3, y: 4 }]);
      undo(store);
      expect(store.getState().canUndo).toBe(false);
    });

    it('does not merge across replaceSchema', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      store.getState().replaceSchema(buildSchema());
      expect(store.getState().canUndo).toBe(false);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(steps(store)).toBe(1);
      expect('e1' in layoutEdges(store)).toBe(false);
    });

    it('keeps one entry across markSaved in the middle of a drag, and isDirty stays true to the facts', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(store.getState().isDirty).toBe(true);
      store.getState().markSaved();
      expect(store.getState().isDirty).toBe(false);
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      expect(store.getState().isDirty).toBe(true);
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 4));
      expect(store.getState().isDirty).toBe(true);

      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      // The saved file has the middle of the drag
      expect(store.getState()).toMatchObject({ canUndo: false, isDirty: true });
      redo(store);
      expect(points(store, 'e1')).toEqual([{ x: 4, y: 5 }]);
      expect(store.getState()).toMatchObject({ canRedo: false, isDirty: true });
      expectDirtyFollowsSave(store);
    });

    it('markSaved after the first event of a drag: undo and redo of the whole drag keep isDirty right at each step', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      store.getState().markSaved();
      expect(store.getState().isDirty).toBe(false);
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      expect('e1' in layoutEdges(store)).toBe(false);
      expect(store.getState().isDirty).toBe(true);
      redo(store);
      // The saved file has [1], the document has [2]: the redo must land on the last state of the drag
      expect(points(store, 'e1')).toEqual([{ x: 2, y: 3 }]);
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      redo(store);
      expect(store.getState().isDirty).toBe(true);
      store.getState().markSaved();
      expect(store.getState().isDirty).toBe(false);
    });

    it('markSaved right after the last event of a drag keeps the document clean, and the next drag is a new entry', () => {
      const { store, clock } = start();

      drag(store, 'g1', waypointsCommand('e1', 1));
      clock.advance(10);
      store.getState().markSaved();
      expect(store.getState().isDirty).toBe(false);
      clock.advance(10);
      drag(store, 'g2', waypointsCommand('e1', 2));
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      expect(points(store, 'e1')).toEqual([{ x: 1, y: 2 }]);
      expect(store.getState().isDirty).toBe(false);
      undo(store);
      expect(store.getState().canUndo).toBe(false);
    });

    it('markSaved still ends the merging of everything that is not a drag gesture', () => {
      const { store, clock } = start();

      run(store, rename('R1'));
      clock.advance(10);
      store.getState().markSaved();
      run(store, rename('R2'));
      expect(steps(store)).toBe(2);

      const key = { isFromKeyboard: true };
      const at = (x: number): EditorCommand => ({
        type: 'moveNodes',
        moves: [{ id: 'a', x, y: 0 }],
      });

      store.getState().dispatch(at(10), key);
      clock.advance(10);
      store.getState().markSaved();
      store.getState().dispatch(at(20), key);
      clock.advance(10);
      store.getState().dispatch(at(30), key);
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      expect(store.getState().schema.layout.nodes.a).toEqual({ x: 10, y: 0 });
      expect(store.getState().isDirty).toBe(false);
    });

    it('a click on a bend point (no gesture) ends the merging at markSaved as before', () => {
      const { store, clock } = start();

      run(store, waypointsCommand('e1', 1));
      store.getState().markSaved();
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      expect(steps(store)).toBe(2);
    });

    it('a gesture key never meets the key of another command, whatever the gesture id says', () => {
      const { store, clock } = start();

      // Gesture ids that spell the field of the label edit and the like
      for (const [i, id] of ['name', 'description', 'type'].entries()) {
        run(store, { type: 'updateEdge', id: 'e2', patch: { name: `n-${id}` } });
        clock.advance(10);
        drag(store, id, waypointsCommand('e2', i + 1));
        clock.advance(10);
        run(store, { type: 'updateEdge', id: 'e2', patch: { name: `m-${id}` } });
        clock.advance(10);
      }

      // Label edits next to each other merge as before; every drag stays apart from them
      expect(steps(store)).toBe(7);
      expect(store.getState().schema).toEqual(buildSchema());
    });

    it('cuts off the redo branch like any new command', () => {
      const { store, clock } = start();

      run(store, rename('R1'));
      clock.advance(5000);
      undo(store);
      expect(store.getState().canRedo).toBe(true);
      drag(store, 'g', waypointsCommand('e1', 1));
      expect(store.getState().canRedo).toBe(false);
    });
  });

  describe('errors in the middle of a drag', () => {
    it('leave the schema, the history and the open entry as they were, and the drag goes on in the same entry', () => {
      const { store, clock } = start();

      drag(store, 'g', waypointsCommand('e1', 1));
      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 2));
      const before = store.getState().schema;

      const bad = store
        .getState()
        .dispatch(
          { type: 'setEdgeWaypoints', id: 'e1', waypoints: [{ x: Number.NaN, y: 0 }] },
          { gesture: 'g' },
        );

      expect(bad.ok).toBe(false);

      if (!bad.ok) {
        expect(bad.error).toBeInstanceOf(ModelError);
        expect(bad.error.code).toBe('invalid_position');
      }

      const ghost = store.getState().dispatch(waypointsCommand('ghost', 1), { gesture: 'g' });

      expect(ghost).toMatchObject({ ok: false, error: { code: 'not_found' } });
      expect(store.getState().schema).toBe(before);
      expect(store.getState().canRedo).toBe(false);

      clock.advance(10);
      drag(store, 'g', waypointsCommand('e1', 3));
      expect(steps(store)).toBe(1);
      expect('e1' in layoutEdges(store)).toBe(false);
    });

    it('do not clear the redo branch and do not make a step on their own', () => {
      const { store } = start();

      run(store, rename('R1'));
      undo(store);
      const result = store.getState().dispatch(waypointsCommand('ghost', 1), { gesture: 'g' });

      expect(result.ok).toBe(false);
      expect(store.getState().canRedo).toBe(true);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().isDirty).toBe(false);
    });

    it('a bad point in the middle of the list rejects the whole command', () => {
      const { store } = start();
      const result = store.getState().dispatch(
        {
          type: 'setEdgeWaypoints',
          id: 'e2',
          waypoints: [
            { x: 1, y: 1 },
            { x: Infinity, y: 1 },
          ],
        },
        { gesture: 'g' },
      );

      expect(result.ok).toBe(false);
      expect(points(store, 'e2')).toEqual([{ x: 9, y: 9 }]);
      expect(store.getState().canUndo).toBe(false);
    });
  });
});
