import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { HISTORY_LIMIT, createEditorStore } from './store';
import { createClock } from './test-support';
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

// The end state of the twenty commands, written by hand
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
      clock.advance(5000); // Far outside the merge window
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
    // The first five additions were evicted and cannot be undone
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
    run(store, { type: 'moveNodes', moves: [{ id: 'b', x: 70, y: 4 }] }); // `y` unchanged: one coordinate only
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
