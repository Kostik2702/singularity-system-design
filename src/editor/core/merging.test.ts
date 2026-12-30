import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { MERGE_WINDOW_MS } from './store';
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

describe('merging', () => {
  it('merges edits of the same field of the same node within 1000 ms into one entry', () => {
    const { store, clock } = setup();

    run(store, nodeName('a', 'A1'));
    clock.advance(400);
    run(store, nodeName('a', 'A12'));
    clock.advance(400);
    run(store, nodeName('a', 'A123'));
    expect(store.getState().schema.nodes[0]?.name).toBe('A123');

    undo(store);
    expect(store.getState().schema).toEqual(base());
    expect(store.getState().canUndo).toBe(false);
    redo(store);
    expect(store.getState().schema.nodes[0]?.name).toBe('A123');
  });

  it('merges schema renames and edge field edits', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(100);
    run(store, rename('R2'));
    clock.advance(100);
    run(store, { type: 'updateEdge', id: 'e1', patch: { name: 'x' } });
    clock.advance(100);
    run(store, { type: 'updateEdge', id: 'e1', patch: { name: 'xy' } });
    undo(store);
    expect(store.getState().schema.name).toBe('R2');
    expect(store.getState().schema.edges[0]?.name).toBeUndefined();
    undo(store);
    expect(store.getState().schema).toEqual(base());
    expect(store.getState().canUndo).toBe(false);
  });

  it('merges at exactly 1000 ms', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(1000);
    run(store, rename('R2'));
    undo(store);
    expect(store.getState().schema.name).toBe('Overview');
    expect(store.getState().canUndo).toBe(false);
  });

  it('does not merge at 1001 ms', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(1001);
    run(store, rename('R2'));
    undo(store);
    expect(store.getState().schema.name).toBe('R1');
    expect(store.getState().canUndo).toBe(true);
  });

  it('does not merge different fields of one node', () => {
    const { store, clock } = setup();

    run(store, nodeName('a', 'A1'));
    clock.advance(100);
    run(store, { type: 'updateNode', id: 'a', patch: { description: 'd' } });
    undo(store);
    expect(store.getState().schema.nodes[0]).toEqual({ id: 'a', type: 'client', name: 'A1' });
  });

  it('does not merge a multi-field patch with a single-field one', () => {
    const { store, clock } = setup();

    run(store, { type: 'updateNode', id: 'a', patch: { name: 'A1', description: 'd' } });
    clock.advance(100);
    run(store, { type: 'updateNode', id: 'a', patch: { name: 'A2', description: 'e' } });
    undo(store);
    expect(store.getState().schema.nodes[0]).toEqual({
      id: 'a',
      type: 'client',
      name: 'A1',
      description: 'd',
    });
  });

  it('does not merge the same field of different elements', () => {
    const { store, clock } = setup();

    run(store, nodeName('a', 'A1'));
    clock.advance(100);
    run(store, nodeName('b', 'B1'));
    undo(store);
    expect(store.getState().schema.nodes.map((node) => node.name)).toEqual(['A1', 'B', 'C']);
  });

  it('does not merge a node and an edge with the same id and field name', () => {
    const { store, clock } = setup();

    run(store, nodeName('a', 'A1'));
    clock.advance(100);
    run(store, { type: 'updateEdge', id: 'e1', patch: { name: 'n' } });
    undo(store);
    expect(store.getState().schema.nodes[0]?.name).toBe('A1');
  });

  it('does not merge different command types and never merges moveNodes', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(100);
    run(store, addServiceNode('d'));
    undo(store);
    expect(store.getState().schema.name).toBe('R1');
    undo(store);

    run(store, { type: 'moveNodes', moves: [{ id: 'a', x: 7, y: 7 }] });
    clock.advance(10);
    run(store, { type: 'moveNodes', moves: [{ id: 'a', x: 8, y: 8 }] });
    undo(store);
    expect(store.getState().schema.layout.nodes.a).toEqual({ x: 7, y: 7 });
  });

  describe('moves from the keyboard', () => {
    const key = { isFromKeyboard: true };
    const at = (id: string, x: number, y = 0): EditorCommand => ({
      type: 'moveNodes',
      moves: [{ id, x, y }],
    });
    const press = (store: EditorStore, command: EditorCommand) =>
      expect(store.getState().dispatch(command, key)).toEqual({ ok: true });
    const place = (store: EditorStore, id: string) => store.getState().schema.layout.nodes[id];

    it('puts presses in a row on the same node into one entry: one undo goes back to the start, one redo to the end', () => {
      const { store, clock } = setup();

      for (let i = 1; i <= 5; i++) {
        press(store, at('a', 1 + 12 * i));
        clock.advance(30);
      }

      expect(place(store, 'a')).toEqual({ x: 61, y: 0 });
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
      redo(store);
      expect(place(store, 'a')).toEqual({ x: 61, y: 0 });
      expect(store.getState().canRedo).toBe(false);
      undo(store);
      expect(store.getState().canUndo).toBe(false);
    });

    it('keeps a held key in one entry however long it is held, as long as no pause exceeds the window', () => {
      const { store, clock } = setup();

      for (let i = 1; i <= 100; i++) {
        press(store, at('a', 1 + 12 * i));
        clock.advance(MERGE_WINDOW_MS - 100);
      }

      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('does not use up the history: 300 presses leave the entries that were there', () => {
      const { store, clock } = setup();

      run(store, rename('R1'));
      clock.advance(5000);

      for (let i = 1; i <= 300; i++) {
        press(store, at('a', 1 + 12 * i));
        clock.advance(30);
      }

      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      undo(store);
      expect(store.getState().schema.name).toBe('Overview');
    });

    it('starts a new entry for another set of nodes, also for a subset and a superset', () => {
      const { store, clock } = setup();
      const both = (x: number): EditorCommand => ({
        type: 'moveNodes',
        moves: [
          { id: 'a', x, y: 0 },
          { id: 'b', x, y: 0 },
        ],
      });

      press(store, at('a', 10));
      clock.advance(10);
      press(store, at('b', 20));
      clock.advance(10);
      press(store, both(30));
      clock.advance(10);
      press(store, at('a', 40));
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 30, y: 0 });
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 10, y: 0 });
      expect(place(store, 'b')).toEqual({ x: 20, y: 0 });
      undo(store);
      expect(place(store, 'b')).toEqual({ x: 3, y: 4 });
      expect(place(store, 'a')).toEqual({ x: 10, y: 0 });
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('merges a set of nodes given in another order', () => {
      const { store, clock } = setup();
      const pair = (first: string, second: string, x: number): EditorCommand => ({
        type: 'moveNodes',
        moves: [
          { id: first, x, y: 0 },
          { id: second, x, y: 0 },
        ],
      });

      press(store, pair('a', 'b', 10));
      clock.advance(10);
      press(store, pair('b', 'a', 20));
      undo(store);
      expect(store.getState().canUndo).toBe(false);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(place(store, 'b')).toEqual({ x: 3, y: 4 });
    });

    it('starts a new entry after a pause longer than the window, and merges at exactly the window', () => {
      const { store, clock } = setup();

      press(store, at('a', 10));
      clock.advance(MERGE_WINDOW_MS);
      press(store, at('a', 20));
      clock.advance(MERGE_WINDOW_MS + 1);
      press(store, at('a', 30));
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 20, y: 0 });
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('does not merge across another command, within the window', () => {
      const { store, clock } = setup();

      press(store, at('a', 10));
      clock.advance(10);
      run(store, rename('R1'));
      clock.advance(10);
      press(store, at('a', 20));
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 10, y: 0 });
      undo(store);
      expect(store.getState().schema.name).toBe('Overview');
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('does not merge with a mouse move before or after it, and mouse moves do not merge with each other', () => {
      const { store, clock } = setup();

      press(store, at('a', 10));
      clock.advance(10);
      run(store, at('a', 20));
      clock.advance(10);
      press(store, at('a', 30));
      clock.advance(10);
      press(store, at('a', 40));
      clock.advance(10);
      run(store, at('a', 50));
      clock.advance(10);
      run(store, at('a', 60));
      const seen: (number | undefined)[] = [];

      while (store.getState().canUndo) {
        undo(store);
        seen.push(place(store, 'a')?.x);
      }

      expect(seen).toEqual([50, 40, 20, 10, 1]);
    });

    it('does not merge across undo or markSaved', () => {
      const { store, clock } = setup();

      press(store, at('a', 10));
      clock.advance(10);
      undo(store);
      press(store, at('a', 20));
      clock.advance(10);
      press(store, at('a', 30));
      store.getState().markSaved();
      clock.advance(10);
      press(store, at('a', 40));
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 30, y: 0 });
      expect(store.getState().isDirty).toBe(false);
      undo(store);
      expect(place(store, 'a')).toEqual({ x: 1, y: 2 });
      expect(store.getState().canUndo).toBe(false);
    });

    it('marks the document unsaved and clean again after the one undo', () => {
      const { store, clock } = setup();

      press(store, at('a', 10));
      clock.advance(10);
      press(store, at('a', 20));
      expect(store.getState().isDirty).toBe(true);
      undo(store);
      expect(store.getState().isDirty).toBe(false);
    });
  });

  it('does not merge across undo or redo', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(100);
    run(store, addServiceNode('d'));
    clock.advance(100);
    undo(store);
    run(store, rename('R2')); // After undo the rename to `R1` must stay a separate entry
    undo(store);
    expect(store.getState().schema.name).toBe('R1');

    redo(store);
    clock.advance(100);
    undo(store);
    redo(store);
    run(store, rename('R3'));
    undo(store);
    expect(store.getState().schema.name).toBe('R2');
  });

  it('does not merge across markSaved, so undo can return to the saved state', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    store.getState().markSaved();
    clock.advance(100);
    run(store, rename('R2'));
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().schema.name).toBe('R1');
    expect(store.getState().isDirty).toBe(false);
  });

  it('measures the window from the last merged edit', () => {
    const { store, clock } = setup();

    run(store, rename('R1'));
    clock.advance(800);
    run(store, rename('R2'));
    clock.advance(800);
    run(store, rename('R3'));
    undo(store);
    expect(store.getState().canUndo).toBe(false);
  });
});
