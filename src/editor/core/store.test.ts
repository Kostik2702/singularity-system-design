import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { abcSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import { HISTORY_LIMIT, MERGE_WINDOW_MS, createEditorStore } from './store';
import { deleteSelection } from './commands';

const base = abcSchema;

function createClock(start = 1_000_000) {
  let time = start;

  return {
    now: () => time,
    set: (value: number) => {
      time = value;

      return time;
    },
    advance: (ms: number) => {
      time += ms;

      return time;
    },
  };
}

function setup() {
  const clock = createClock();
  const store = createEditorStore(base(), { now: clock.now });

  return { store, clock };
}

function rename(name: string): EditorCommand {
  return { type: 'renameSchema', name };
}

function nodeName(id: string, name: string): EditorCommand {
  return {
    type: 'updateNode',
    id,
    patch: { name },
  };
}

function addServiceNode(id: string): EditorCommand {
  return {
    type: 'addNode',
    args: { id, type: 'service', name: id.toUpperCase(), position: { x: 0, y: 0 } },
  };
}

function run(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  expect(result).toEqual({ ok: true });
}

function undo(store: EditorStore) {
  store.getState().undo();
}

function redo(store: EditorStore) {
  store.getState().redo();
}

function twentyCommands(): EditorCommand[] {
  return [
    addServiceNode('d'),
    addServiceNode('f'),
    { type: 'addEdge', args: { id: 'e4', type: 'http', from: 'd', to: 'f' } },
    { type: 'addEdge', args: { id: 'e5', type: 'http', from: 'a', to: 'd' } },
    nodeName('a', 'A2'),
    { type: 'updateNode', id: 'b', patch: { description: 'new desc' } },
    { type: 'updateNode', id: 'c', patch: { type: 'cache' } },
    { type: 'updateNode', id: 'd', patch: { props: { k: 1 } } },
    { type: 'updateEdge', id: 'e1', patch: { name: 'N' } },
    { type: 'updateEdge', id: 'e2', patch: { type: 'grpc' } },
    { type: 'updateEdge', id: 'e3', patch: { description: 'x' } },
    {
      type: 'moveNodes',
      moves: [
        { id: 'a', x: 10, y: 20 },
        { id: 'b', x: 30, y: 40 },
      ],
    },
    { type: 'moveNodes', moves: [{ id: 'c', x: 50, y: 60 }] },
    rename('Renamed'),
    { type: 'removeEdges', ids: ['e3'] },
    { type: 'removeNodes', ids: ['b'] },
    addServiceNode('g'),
    { type: 'addEdge', args: { id: 'e6', type: 'http', from: 'g', to: 'c' } },
    nodeName('f', 'F2'),
    { type: 'removeNodes', ids: ['d', 'f'] },
  ];
}

// the end state of the twenty commands, written by hand
const END_STATE = {
  formatVersion: 1,
  id: 'sch_1',
  kind: 'architecture',
  name: 'Renamed',
  nodes: [
    { id: 'a', type: 'client', name: 'A2' },
    { id: 'c', type: 'cache', name: 'C' },
    { id: 'g', type: 'service', name: 'G' },
  ],
  edges: [{ id: 'e6', type: 'http', from: { node: 'g' }, to: { node: 'c' } }],
  layout: {
    nodes: { a: { x: 10, y: 20 }, c: { x: 50, y: 60 }, g: { x: 0, y: 0 } },
    edges: { e6: { waypoints: [] } },
  },
};

describe('history chain', () => {
  it('undoes 20 distinct commands step by step to the original schema and redoes them to the end', () => {
    const { store, clock } = setup();
    const chain = twentyCommands();

    expect(chain).toHaveLength(20);
    expect(new Set(chain.map((command) => command.type)).size).toBe(8);

    const snapshots: SchemaFile[] = [structuredClone(store.getState().schema)];

    for (const command of chain) {
      clock.advance(5000); // far outside the merge window
      run(store, command);
      snapshots.push(structuredClone(store.getState().schema));
    }

    expect(snapshots).toHaveLength(21);
    expect(snapshots[0]).toEqual(base());
    expect(store.getState().schema).toEqual(END_STATE);

    for (let step = 20; step >= 1; step--) {
      undo(store);
      expect(store.getState().schema).toEqual(snapshots[step - 1]);
    }

    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true });

    for (let step = 1; step <= 20; step++) {
      redo(store);
      expect(store.getState().schema).toEqual(snapshots[step]);
    }

    expect(store.getState()).toMatchObject({ canRedo: false, canUndo: true });
  });

  it('a new command after undo clears redo', () => {
    const { store, clock } = setup();

    run(store, rename('One'));
    clock.advance(5000);
    run(store, addServiceNode('d'));
    undo(store);
    expect(store.getState().canRedo).toBe(true);

    clock.advance(5000);
    run(store, addServiceNode('e'));
    expect(store.getState().canRedo).toBe(false);
    const after = store.getState().schema;

    redo(store);
    expect(store.getState().schema).toBe(after);
    expect(store.getState().schema.nodes.map((node) => node.id)).toEqual(['a', 'b', 'c', 'e']);
  });

  it('undo and redo on empty stacks do nothing', () => {
    const { store } = setup();
    const before = store.getState().schema;

    undo(store);
    redo(store);
    expect(store.getState().schema).toBe(before);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().canRedo).toBe(false);
  });

  it('keeps at most 200 entries: after 205 commands exactly 200 undo steps exist', () => {
    const { store, clock } = setup();

    for (let i = 1; i <= 205; i++) {
      clock.advance(5000);
      run(store, addServiceNode(`n${i}`));
    }

    let steps = 0;

    while (store.getState().canUndo) {
      undo(store);
      steps++;
    }

    expect(HISTORY_LIMIT).toBe(200);
    expect(steps).toBe(200);
    // the first five additions were evicted and cannot be undone
    expect(store.getState().schema.nodes.map((node) => node.id)).toEqual([
      'a',
      'b',
      'c',
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
    ]);
  });
});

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

    run(store, rename('Overview')); // same name as now
    run(store, { type: 'moveNodes', moves: [] });
    const state = store.getState();

    expect(state.schema).toBe(before);
    expect(state.canUndo).toBe(false);
    expect(state.isDirty).toBe(false);
  });
});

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
    run(store, rename('R2')); // after undo the rename R1 must stay a separate entry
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
  // e1 has no layout entry at all, e2 has one point, e3 has an entry with no points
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

      run(store, waypointsCommand('e2')); // different: one point -> none
      undo(store);
      store.getState().markSaved();
      const saved = store.getState().schema;

      run(store, { type: 'setEdgeWaypoints', id: 'e2', waypoints: [{ x: 9, y: 9 }] });
      run(store, waypointsCommand('e3')); // an entry with no points -> no points
      run(store, waypointsCommand('e1')); // no entry -> no points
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
      expect(steps(store)).toBe(1); // merged as a rename, not because of the gesture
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
      // the saved file has the middle of the drag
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
      // the saved file has [1], the document has [2]: the redo must land on the last state of the drag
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

      // gesture ids that spell the field of the label edit and the like
      for (const [i, id] of ['name', 'description', 'type'].entries()) {
        run(store, { type: 'updateEdge', id: 'e2', patch: { name: `n-${id}` } });
        clock.advance(10);
        drag(store, id, waypointsCommand('e2', i + 1));
        clock.advance(10);
        run(store, { type: 'updateEdge', id: 'e2', patch: { name: `m-${id}` } });
        clock.advance(10);
      }

      // label edits next to each other merge as before; every drag stays apart from them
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
    run(store, addServiceNode('e')); // the saved state (with d) is cut off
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
    undo(store); // back to the saved state
    expect(store.getState().isDirty).toBe(false);
    clock.advance(5000);
    run(store, addServiceNode('e')); // cuts off "d", not the saved state
    expect(store.getState().isDirty).toBe(true);
    undo(store);
    expect(store.getState().isDirty).toBe(false);
  });

  it('stays dirty when the saved state is evicted by the history limit', () => {
    const { store, clock } = setup();

    store.getState().markSaved(); // saved = the initial state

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
    run(store, addServiceNode('extra')); // evicts the oldest entry, so the initial state is unreachable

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
    run(store, { type: 'removeNodes', ids: ['b'] }); // takes e1 and e2 too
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
    run(store, rename('R2')); // same millisecond or nearby: merges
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

describe('history of moves', () => {
  const MANY = 500;

  function manyNodes(): SchemaFile {
    const schema = base();

    for (let i = 0; i < MANY; i++) {
      schema.nodes.push({ id: `m${i}`, type: 'service', name: `M${i}` });
      schema.layout.nodes[`m${i}`] = { x: i, y: -i };
    }

    return schema;
  }

  const moveAll = (x: number): EditorCommand => ({
    type: 'moveNodes',
    moves: Array.from({ length: MANY }, (_, i) => ({ id: `m${i}`, x: x + i, y: x - i })),
  });

  it('undo and redo of a move of 500 nodes restore the schema as it was and keep the untouched parts', () => {
    const store = createEditorStore(manyNodes());
    const start = store.getState().schema;

    run(store, moveAll(1000));
    const moved = store.getState().schema;

    expect(moved.layout.nodes['m7']).toEqual({ x: 1007, y: 993 });
    expect(moved.layout.nodes['a']).toBe(start.layout.nodes['a']);

    undo(store);
    const back = store.getState().schema;

    expect(back).toEqual(start);
    expect(back.nodes).toBe(start.nodes);
    expect(back.edges).toBe(start.edges);
    expect(back.layout.edges).toBe(start.layout.edges);
    expect(back.layout.nodes['a']).toBe(start.layout.nodes['a']);

    redo(store);
    const again = store.getState().schema;

    expect(again).toEqual(moved);
    expect(again.nodes).toBe(start.nodes);
    expect(again.layout.nodes['c']).toBe(start.layout.nodes['c']);
  });

  it('a move of two of the nodes keeps the layout entries of the others through undo and redo', () => {
    const { store } = setup();
    const start = store.getState().schema;

    run(store, { type: 'moveNodes', moves: [{ id: 'a', x: 50, y: 60 }] });
    run(store, { type: 'moveNodes', moves: [{ id: 'b', x: 70, y: 4 }] }); // y unchanged: one coordinate only
    undo(store);
    undo(store);
    expect(store.getState().schema).toEqual(start);
    expect(store.getState().schema.layout.nodes['c']).toBe(start.layout.nodes['c']);
    redo(store);
    redo(store);
    expect(store.getState().schema.layout.nodes['a']).toEqual({ x: 50, y: 60 });
    expect(store.getState().schema.layout.nodes['b']).toEqual({ x: 70, y: 4 });
    expect(store.getState().schema.layout.nodes['c']).toBe(start.layout.nodes['c']);
  });

  it('presses of the keyboard on 500 nodes in a row share one entry and undo goes back to the start', () => {
    const clock = createClock();
    const store = createEditorStore(manyNodes(), { now: clock.now });
    const start = store.getState().schema;

    for (let i = 1; i <= 3; i++) {
      expect(store.getState().dispatch(moveAll(10 * i), { isFromKeyboard: true })).toEqual({
        ok: true,
      });
      clock.advance(30);
    }

    undo(store);
    expect(store.getState().schema).toEqual(start);
    expect(store.getState().canUndo).toBe(false);
    redo(store);
    expect(store.getState().schema.layout.nodes['m3']).toEqual({ x: 33, y: 27 });
  });

  it('a move that adds the layout entry of a node undoes and redoes with the other patches in order', () => {
    const schema = base();

    delete schema.layout.nodes['c'];
    const store = createEditorStore(schema);
    const start = store.getState().schema;

    run(store, {
      type: 'moveNodes',
      moves: [
        { id: 'a', x: 9, y: 9 },
        { id: 'c', x: 8, y: 8 },
      ],
    });
    expect(store.getState().schema.layout.nodes['c']).toEqual({ x: 8, y: 8 });
    undo(store);
    expect(store.getState().schema).toEqual(start);
    redo(store);
    expect(store.getState().schema.layout.nodes['c']).toEqual({ x: 8, y: 8 });
    expect(store.getState().schema.layout.nodes['a']).toEqual({ x: 9, y: 9 });
  });
});

describe('removeSelection', () => {
  // unknown fields on elements and in the layout must survive the round trip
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
    // arrays keep their order byte for byte; only the key order inside the layout maps may differ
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

function expectNodeUndone(store: EditorStore, id: string) {
  const own = (target: object, key: string) => Object.hasOwn(target, key);
  const layout = () => store.getState().schema.layout.nodes;
  const findNode = () => store.getState().schema.nodes.find((node) => node.id === id);

  undo(store);
  expect(findNode()?.props).toBeUndefined();
  expect(layout()[id]).toEqual({ x: 30, y: 40 });
  undo(store);
  expect(layout()[id]).toEqual({ x: 1, y: 2 });
  undo(store);
  expect(findNode()).toBeUndefined();
  expect(own(layout(), id)).toBe(false);
  expect(Object.keys(layout()).sort()).toEqual(['a', 'b', 'c']);
}

function expectNodeRedone(store: EditorStore, id: string) {
  const layout = () => store.getState().schema.layout.nodes;
  const findNode = () => store.getState().schema.nodes.find((node) => node.id === id);

  redo(store);
  expect(layout()[id]).toEqual({ x: 1, y: 2 });
  redo(store);
  expect(layout()[id]).toEqual({ x: 30, y: 40 });
  redo(store);
  expect(findNode()?.props).toEqual({ tech: 'Go', constructor: 'x' });
  expect(store.getState().canRedo).toBe(false);
  expect(Object.getPrototypeOf(layout())).toBe(Object.prototype);
}

function expectEdgeUndone(store: EditorStore, id: string) {
  const own = (target: object, key: string) => Object.hasOwn(target, key);
  const layout = () => store.getState().schema.layout.edges;
  const findEdge = () => store.getState().schema.edges.find((edge) => edge.id === id);

  undo(store);
  expect(findEdge()?.props).toBeUndefined();
  undo(store);
  expect(layout()[id]).toEqual({ waypoints: [{ x: 7, y: 8 }] });
  undo(store);
  expect(layout()[id]).toEqual({ waypoints: [] });
  undo(store);
  expect(findEdge()).toBeUndefined();
  expect(own(layout(), id)).toBe(false);
  expect(Object.keys(layout()).sort()).toEqual(['e1', 'e2', 'e3']);
}

function expectEdgeRedone(store: EditorStore, id: string) {
  const layout = () => store.getState().schema.layout.edges;
  const findEdge = () => store.getState().schema.edges.find((edge) => edge.id === id);

  redo(store);
  redo(store);
  redo(store);
  redo(store);
  expect(layout()[id]).toEqual({
    waypoints: [
      { x: 7, y: 8 },
      { x: 9, y: 10 },
    ],
  });
  expect(findEdge()?.props).toEqual({ constructor: 1, prototype: 2 });
  expect(store.getState().canRedo).toBe(false);
}

// Ids that are keys of Object.prototype (but not the reserved constructor, prototype, __proto__) go through edit, undo
// and redo like any other, and the layout maps stay plain own-key maps.
describe('ids that are Object.prototype keys (SSD-190)', () => {
  const own = (target: object, id: string) => Object.hasOwn(target, id);
  const protoKeys = () => [
    Reflect.ownKeys(Object.prototype).map(String).sort().join(','),
    ...['toString', 'valueOf'].map((key) =>
      Reflect.ownKeys((Object.prototype as unknown as Record<string, object>)[key]!)
        .map(String)
        .sort()
        .join(','),
    ),
  ];

  describe.each(['toString', 'valueOf'])('id "%s"', (id) => {
    it('node: add, move, change props, then undo and redo each step', () => {
      const { store, clock } = setup();
      const pollution = protoKeys();
      const layout = () => store.getState().schema.layout.nodes;
      const findNode = () => store.getState().schema.nodes.find((node) => node.id === id);

      run(store, {
        type: 'addNode',
        args: { id, type: 'service', name: 'N', position: { x: 1, y: 2 } },
      });
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, { type: 'moveNodes', moves: [{ id, x: 30, y: 40 }] });
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, { type: 'updateNode', id, patch: { props: { tech: 'Go', constructor: 'x' } } });
      expect(own(layout(), id)).toBe(true);
      expect(layout()[id]).toEqual({ x: 30, y: 40 });
      expect(findNode()?.props).toEqual({ tech: 'Go', constructor: 'x' });

      expectNodeUndone(store, id);
      expectNodeRedone(store, id);
      expect(protoKeys()).toEqual(pollution);
    });

    it('edge: add, change bend points, change props, then undo and redo each step', () => {
      const { store, clock } = setup();
      const pollution = protoKeys();
      const layout = () => store.getState().schema.layout.edges;
      const findEdge = () => store.getState().schema.edges.find((edge) => edge.id === id);

      run(store, { type: 'addEdge', args: { id, type: 'http', from: 'a', to: 'b' } });
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, { type: 'setEdgeWaypoints', id, waypoints: [{ x: 7, y: 8 }] });
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, {
        type: 'setEdgeWaypoints',
        id,
        waypoints: [
          { x: 7, y: 8 },
          { x: 9, y: 10 },
        ],
      });
      clock.advance(MERGE_WINDOW_MS + 1);
      run(store, { type: 'updateEdge', id, patch: { props: { constructor: 1, prototype: 2 } } });
      expect(layout()[id]).toEqual({
        waypoints: [
          { x: 7, y: 8 },
          { x: 9, y: 10 },
        ],
      });
      expect(findEdge()?.props).toEqual({ constructor: 1, prototype: 2 });

      expectEdgeUndone(store, id);
      expectEdgeRedone(store, id);
      expect(Object.getPrototypeOf(layout())).toBe(Object.prototype);
      expect(protoKeys()).toEqual(pollution);
    });

    it('a removed node with its edge comes back with its layout entries on undo', () => {
      const { store } = setup();

      run(store, {
        type: 'addNode',
        args: { id, type: 'service', name: 'N', position: { x: 1, y: 2 } },
      });
      run(store, { type: 'addEdge', args: { id: 'ex', type: 'http', from: id, to: 'a' } });
      run(store, { type: 'setEdgeWaypoints', id: 'ex', waypoints: [{ x: 5, y: 5 }] });
      run(store, { type: 'removeNodes', ids: [id] });
      expect(own(store.getState().schema.layout.nodes, id)).toBe(false);
      expect(own(store.getState().schema.layout.edges, 'ex')).toBe(false);
      undo(store);
      expect(store.getState().schema.layout.nodes[id]).toEqual({ x: 1, y: 2 });
      expect(store.getState().schema.layout.edges['ex']).toEqual({ waypoints: [{ x: 5, y: 5 }] });
      redo(store);
      expect(own(store.getState().schema.layout.nodes, id)).toBe(false);
    });
  });

  it.each(['constructor', 'prototype', '__proto__'])(
    'the reserved id "%s": addNode and addEdge give invalid_id, other commands not_found, history untouched',
    (id) => {
      const { store } = setup();
      const before = store.getState().schema;
      const commands: [EditorCommand, string][] = [
        [
          { type: 'addNode', args: { id, type: 'service', name: 'N', position: { x: 0, y: 0 } } },
          'invalid_id',
        ],
        [{ type: 'addEdge', args: { id, type: 'http', from: 'a', to: 'b' } }, 'invalid_id'],
        [{ type: 'moveNodes', moves: [{ id, x: 1, y: 1 }] }, 'not_found'],
        [{ type: 'setEdgeWaypoints', id, waypoints: [{ x: 1, y: 1 }] }, 'not_found'],
        [{ type: 'removeNodes', ids: [id] }, 'not_found'],
        [{ type: 'removeEdges', ids: [id] }, 'not_found'],
      ];

      for (const [command, code] of commands) {
        const result = store.getState().dispatch(command);

        expect(result.ok).toBe(false);

        if (!result.ok) {
          expect(result.error.code).toBe(code);
        }
      }

      expect(store.getState().schema).toBe(before);
      expect(store.getState().canUndo).toBe(false);
      expect(Object.getPrototypeOf(before.layout.nodes)).toBe(Object.prototype);
    },
  );
});
