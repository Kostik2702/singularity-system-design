import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { MERGE_WINDOW_MS } from './store';
import { setup, run, undo, redo } from './testing/store-steps';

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
describe('ids that are Object.prototype keys', () => {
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
