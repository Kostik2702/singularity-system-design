import { enablePatches, produce, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { ModelError } from '../../model/ops';
import {
  applyCommand,
  deleteSelection,
  isGestureCommand,
  mergeKey,
  type EditorCommand,
} from './commands';

enablePatches();

const move = (...ids: string[]): EditorCommand => ({
  type: 'moveNodes',
  moves: ids.map((id, i) => ({ id, x: 12 * (i + 1), y: 0 })),
});

describe('mergeKey: moveNodes', () => {
  it('is null without the keyboard mark, so a mouse move never merges', () => {
    expect(mergeKey(move('a'))).toBeNull();
    expect(mergeKey(move('a'), {})).toBeNull();
    expect(mergeKey(move('a'), { keyboard: false })).toBeNull();
  });

  it('is a key with the keyboard mark, equal for the same set of nodes whatever the order and the positions', () => {
    const key = mergeKey(move('a', 'b'), { keyboard: true });
    expect(key).not.toBeNull();
    expect(mergeKey(move('b', 'a'), { keyboard: true })).toBe(key);
    const moved: EditorCommand = {
      type: 'moveNodes',
      moves: [
        { id: 'a', x: 99, y: 99 },
        { id: 'b', x: -5, y: 7 },
        { id: 'a', x: 98, y: 98 },
      ],
    };
    expect(mergeKey(moved, { keyboard: true })).toBe(key);
  });

  it('differs for another set of nodes, a subset, and an empty set', () => {
    const key = mergeKey(move('a', 'b'), { keyboard: true });
    expect(mergeKey(move('a', 'c'), { keyboard: true })).not.toBe(key);
    expect(mergeKey(move('a'), { keyboard: true })).not.toBe(key);
    expect(mergeKey(move(), { keyboard: true })).not.toBe(key);
  });

  it('differs from the keys of the text edits, even for a node with the same id', () => {
    const edit = mergeKey({ type: 'updateNode', id: 'a', patch: { name: 'x' } });
    expect(mergeKey(move('a'), { keyboard: true })).not.toBe(edit);
  });

  it('is ignored by the other commands', () => {
    const rename: EditorCommand = { type: 'renameSchema', name: 'R' };
    const add: EditorCommand = {
      type: 'addNode',
      args: { id: 'z', type: 'service', name: 'Z', position: { x: 0, y: 0 } },
    };
    expect(mergeKey(rename, { keyboard: true })).toBe(mergeKey(rename));
    expect(mergeKey(add, { keyboard: true })).toBeNull();
  });
});

const waypoints = (id: string, ...xs: number[]): EditorCommand => ({
  type: 'setEdgeWaypoints',
  id,
  waypoints: xs.map((x) => ({ x, y: 0 })),
});

describe('mergeKey: setEdgeWaypoints', () => {
  it('is null without a gesture, so a click on a bend point never merges', () => {
    expect(mergeKey(waypoints('e1', 1))).toBeNull();
    expect(mergeKey(waypoints('e1', 1), {})).toBeNull();
    expect(mergeKey(waypoints('e1', 1), { keyboard: true })).toBeNull();
  });

  it('is one key for the same edge and gesture, whatever the points', () => {
    const key = mergeKey(waypoints('e1', 1), { gesture: 'g1' });
    expect(key).not.toBeNull();
    expect(mergeKey(waypoints('e1', 5, 6, 7), { gesture: 'g1' })).toBe(key);
    expect(mergeKey(waypoints('e1'), { gesture: 'g1' })).toBe(key);
  });

  it('differs for another gesture, another edge, and from the keys of other commands', () => {
    const key = mergeKey(waypoints('e1', 1), { gesture: 'g1' });
    expect(mergeKey(waypoints('e1', 1), { gesture: 'g2' })).not.toBe(key);
    expect(mergeKey(waypoints('e2', 1), { gesture: 'g1' })).not.toBe(key);
    expect(mergeKey({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } })).not.toBe(key);
    expect(mergeKey(move('e1'), { gesture: 'g1' })).toBeNull();
  });

  it('never equals the key of another command, whatever the gesture id spells', () => {
    const edits = [
      mergeKey({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } }),
      mergeKey({ type: 'updateEdge', id: 'e1', patch: { description: 'x' } }),
      mergeKey({ type: 'updateNode', id: 'e1', patch: { name: 'x' } }),
      mergeKey({ type: 'renameSchema', name: 'x' }),
      mergeKey(move('e1'), { keyboard: true }),
    ];
    for (const gesture of ['name', 'description', 'keyboard-move', 'waypoints', 'schema', '']) {
      const key = mergeKey(waypoints('e1', 1), { gesture });
      expect(key).not.toBeNull();
      for (const edit of edits) expect(edit).not.toBe(key);
    }
  });

  it('is not confused by ids that contain the separators', () => {
    expect(mergeKey(waypoints('e1","g', 1), { gesture: 'x' })).not.toBe(
      mergeKey(waypoints('e1', 1), { gesture: 'g","x' }),
    );
  });
});

describe('isGestureCommand', () => {
  it('is true only for setEdgeWaypoints with a gesture', () => {
    expect(isGestureCommand(waypoints('e1', 1), { gesture: 'g' })).toBe(true);
    expect(isGestureCommand(waypoints('e1', 1))).toBe(false);
    expect(isGestureCommand(waypoints('e1', 1), { keyboard: true })).toBe(false);
    expect(isGestureCommand(move('a'), { gesture: 'g' })).toBe(false);
    expect(isGestureCommand({ type: 'renameSchema', name: 'R' }, { gesture: 'g' })).toBe(false);
  });
});

describe('applyCommand: setEdgeWaypoints', () => {
  const schema = (): SchemaFile => ({
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: {}, edges: {} },
  });

  it('sets the waypoints of the edge in the layout', () => {
    const next = produce(schema(), (d) => applyCommand(d, waypoints('e1', 1, 2)));
    expect(next.layout.edges.e1).toEqual({
      waypoints: [
        { x: 1, y: 0 },
        { x: 2, y: 0 },
      ],
    });
  });

  it('records nothing for the same points: equal list, none to none, none to a missing entry', () => {
    const withPoint = produce(schema(), (d) => applyCommand(d, waypoints('e1', 1)));
    const patches = (from: SchemaFile, command: EditorCommand) =>
      produceWithPatches(from, (d) => applyCommand(d, command))[1];
    expect(patches(withPoint, waypoints('e1', 1))).toEqual([]);
    const cleared = produce(withPoint, (d) => applyCommand(d, waypoints('e1')));
    expect(cleared.layout.edges.e1).toEqual({ waypoints: [] });
    expect(patches(cleared, waypoints('e1'))).toEqual([]);
    expect(patches(schema(), waypoints('e1'))).toEqual([]);
  });

  it('records a change of count, order or one coordinate', () => {
    const two = produce(schema(), (d) => applyCommand(d, waypoints('e1', 1, 2)));
    const patches = (command: EditorCommand) =>
      produceWithPatches(two, (d) => applyCommand(d, command))[1];
    expect(patches(waypoints('e1', 1))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 2, 3))).not.toEqual([]);
    expect(patches(waypoints('e1', 2, 1))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 3))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 2))).toEqual([]);
  });

  it('passes the errors of the model: not_found and invalid_position', () => {
    expect(() => produce(schema(), (d) => applyCommand(d, waypoints('nope', 1)))).toThrow(
      expect.objectContaining({ code: 'not_found' }) as ModelError,
    );
    const bad: EditorCommand = {
      type: 'setEdgeWaypoints',
      id: 'e1',
      waypoints: [{ x: Number.NaN, y: 0 }],
    };
    expect(() => produce(schema(), (d) => applyCommand(d, bad))).toThrow(
      expect.objectContaining({ code: 'invalid_position' }) as ModelError,
    );
  });
});

describe('deleteSelection', () => {
  const schema: SchemaFile = {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
      { id: 'c', type: 'db', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'c' } },
    ],
    layout: { nodes: {}, edges: {} },
  };

  function sent(target: { nodes: string[]; edges: string[] }, accept = () => true) {
    const commands: EditorCommand[] = [];
    deleteSelection(schema, target, (command) => {
      commands.push(command);
      return accept();
    });
    return commands;
  }

  it('sends one removeSelection for nodes plus the edges that stay', () => {
    expect(sent({ nodes: ['a'], edges: ['e1', 'e2'] })).toEqual([
      { type: 'removeSelection', nodes: ['a'], edges: ['e2'] },
    ]);
  });

  it('keeps removeNodes for nodes only and removeEdges for edges only', () => {
    expect(sent({ nodes: ['a'], edges: [] })).toEqual([{ type: 'removeNodes', ids: ['a'] }]);
    expect(sent({ nodes: [], edges: ['e1', 'e2'] })).toEqual([
      { type: 'removeEdges', ids: ['e1', 'e2'] },
    ]);
  });

  it('leaves the edges of a removed node (either end) to removeNodes', () => {
    expect(sent({ nodes: ['b'], edges: ['e1', 'e2'] })).toEqual([
      { type: 'removeNodes', ids: ['b'] },
    ]);
  });

  it('skips an edge id the schema does not have, and sends nothing for an empty target', () => {
    expect(sent({ nodes: [], edges: ['ghost', 'e2'] })).toEqual([
      { type: 'removeEdges', ids: ['e2'] },
    ]);
    expect(sent({ nodes: [], edges: ['ghost'] })).toEqual([]);
    expect(sent({ nodes: [], edges: [] })).toEqual([]);
  });

  it('sends a single command even when it is rejected', () => {
    expect(sent({ nodes: ['a'], edges: ['e2'] }, () => false)).toEqual([
      { type: 'removeSelection', nodes: ['a'], edges: ['e2'] },
    ]);
  });
});
