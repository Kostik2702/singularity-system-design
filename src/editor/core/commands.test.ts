import { enablePatches, produce, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { ContractCommand } from '@/common/types/editor/contract-commands';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { DeleteTarget } from '@/common/types/editor/editor-selection';
import type { SchemaCommand } from '@/common/types/editor/schema-commands';
import { blankSchema } from '@/model/fixtures';
import { ModelError } from '@/model/ops';
import './contract-commands';
import { emptyContractsFile } from '@/model/contracts';
import { applyCommand, applyContractCommand, deleteSelection, mergePolicy } from './commands';

enablePatches();

function move(...ids: string[]): SchemaCommand {
  return {
    type: 'moveNodes',
    moves: ids.map((id, i) => ({ id, x: 12 * (i + 1), y: 0 })),
  };
}

describe('mergePolicy: moveNodes', () => {
  it('is null without the keyboard mark, so a mouse move never merges', () => {
    expect(mergePolicy(move('a'))).toBeNull();
    expect(mergePolicy(move('a'), {})).toBeNull();
    expect(mergePolicy(move('a'), { isFromKeyboard: false })).toBeNull();
  });

  it('is a key with the keyboard mark, equal for the same set of nodes whatever the order and the positions', () => {
    const policy = mergePolicy(move('a', 'b'), { isFromKeyboard: true });

    expect(policy).not.toBeNull();
    const key = policy?.key;

    expect(mergePolicy(move('b', 'a'), { isFromKeyboard: true })?.key).toBe(key);
    const moved: SchemaCommand = {
      type: 'moveNodes',
      moves: [
        { id: 'a', x: 99, y: 99 },
        { id: 'b', x: -5, y: 7 },
        { id: 'a', x: 98, y: 98 },
      ],
    };

    expect(mergePolicy(moved, { isFromKeyboard: true })?.key).toBe(key);
  });

  it('differs for another set of nodes, a subset, and an empty set', () => {
    const key = mergePolicy(move('a', 'b'), { isFromKeyboard: true })?.key;

    expect(mergePolicy(move('a', 'c'), { isFromKeyboard: true })?.key).not.toBe(key);
    expect(mergePolicy(move('a'), { isFromKeyboard: true })?.key).not.toBe(key);
    expect(mergePolicy(move(), { isFromKeyboard: true })?.key).not.toBe(key);
  });

  it('differs from the keys of the text edits, even for a node with the same id', () => {
    const edit = mergePolicy({ type: 'updateNode', id: 'a', patch: { name: 'x' } })?.key;

    expect(mergePolicy(move('a'), { isFromKeyboard: true })?.key).not.toBe(edit);
  });

  it('is ignored by the other commands', () => {
    const rename: SchemaCommand = { type: 'renameSchema', name: 'R' };
    const add: SchemaCommand = {
      type: 'addNode',
      args: { id: 'z', type: 'service', name: 'Z', position: { x: 0, y: 0 } },
    };

    expect(mergePolicy(rename, { isFromKeyboard: true })).toEqual(mergePolicy(rename));
    expect(mergePolicy(add, { isFromKeyboard: true })).toBeNull();
  });
});

function waypoints(id: string, ...xs: number[]): SchemaCommand {
  return {
    type: 'setEdgeWaypoints',
    id,
    waypoints: xs.map((x) => ({ x, y: 0 })),
  };
}

describe('mergePolicy: setEdgeWaypoints', () => {
  it('is null without a gesture, so a click on a bend point never merges', () => {
    expect(mergePolicy(waypoints('e1', 1))).toBeNull();
    expect(mergePolicy(waypoints('e1', 1), {})).toBeNull();
    expect(mergePolicy(waypoints('e1', 1), { isFromKeyboard: true })).toBeNull();
  });

  it('is one key for the same edge and gesture, whatever the points', () => {
    const policy = mergePolicy(waypoints('e1', 1), { gesture: 'g1' });

    expect(policy).not.toBeNull();
    const key = policy?.key;

    expect(mergePolicy(waypoints('e1', 5, 6, 7), { gesture: 'g1' })?.key).toBe(key);
    expect(mergePolicy(waypoints('e1'), { gesture: 'g1' })?.key).toBe(key);
  });

  it('differs for another gesture, another edge, and from the keys of other commands', () => {
    const key = mergePolicy(waypoints('e1', 1), { gesture: 'g1' })?.key;

    expect(mergePolicy(waypoints('e1', 1), { gesture: 'g2' })?.key).not.toBe(key);
    expect(mergePolicy(waypoints('e2', 1), { gesture: 'g1' })?.key).not.toBe(key);
    expect(mergePolicy({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } })?.key).not.toBe(key);
    expect(mergePolicy(move('e1'), { gesture: 'g1' })).toBeNull();
  });

  it('never equals the key of another command, whatever the gesture id spells', () => {
    const edits = [
      mergePolicy({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } })?.key,
      mergePolicy({ type: 'updateEdge', id: 'e1', patch: { description: 'x' } })?.key,
      mergePolicy({ type: 'updateNode', id: 'e1', patch: { name: 'x' } })?.key,
      mergePolicy({ type: 'renameSchema', name: 'x' })?.key,
      mergePolicy(move('e1'), { isFromKeyboard: true })?.key,
    ];

    for (const gesture of ['name', 'description', 'keyboard-move', 'waypoints', 'schema', '']) {
      const policy = mergePolicy(waypoints('e1', 1), { gesture });

      expect(policy).not.toBeNull();

      for (const edit of edits) {
        expect(edit).not.toBe(policy?.key);
      }
    }
  });

  it('is not confused by ids that contain the separators', () => {
    expect(mergePolicy(waypoints('e1","g', 1), { gesture: 'x' })?.key).not.toBe(
      mergePolicy(waypoints('e1', 1), { gesture: 'g","x' })?.key,
    );
  });
});

describe('mergePolicy: setEdgeWaypoints from the arrow keys', () => {
  const arrow = (id: string, arrowBend: number, ...xs: number[]) =>
    mergePolicy(waypoints(id, ...xs), { arrowBend });

  it('is one key for the same edge and bend, whatever the points, closed by the merge window', () => {
    const policy = arrow('e1', 0, 1);

    expect(policy).not.toBeNull();
    expect(policy?.isGesture).toBe(false);
    expect(arrow('e1', 0, 5, 6, 7)?.key).toBe(policy?.key);
  });

  it('differs for another bend and another edge', () => {
    const key = arrow('e1', 0, 1)?.key;

    expect(arrow('e1', 1, 1)?.key).not.toBe(key);
    expect(arrow('e2', 0, 1)?.key).not.toBe(key);
  });

  it('never equals the key of a drag gesture or of another command', () => {
    const key = arrow('e1', 0, 1)?.key;
    const drag = mergePolicy(waypoints('e1', 1), { gesture: '0' })?.key;

    expect(drag).not.toBe(key);
    const others = [
      mergePolicy({ type: 'updateEdge', id: 'e1', patch: { name: 'x' } })?.key,
      mergePolicy({ type: 'updateNode', id: 'e1', patch: { name: 'x' } })?.key,
      mergePolicy({ type: 'renameSchema', name: 'x' })?.key,
      mergePolicy(move('e1'), { isFromKeyboard: true })?.key,
    ];

    for (const other of others) {
      expect(other).not.toBe(key);
      expect(other).not.toBe(drag);
    }
  });

  it('is ignored by the other commands', () => {
    const add: SchemaCommand = {
      type: 'addNode',
      args: { id: 'z', type: 'service', name: 'Z', position: { x: 0, y: 0 } },
    };
    const commands: SchemaCommand[] = [move('a'), add, { type: 'renameSchema', name: 'R' }];

    for (const command of commands) {
      expect(mergePolicy(command, { arrowBend: 0 })).toEqual(mergePolicy(command));
    }
  });
});

describe('mergePolicy: gesture flag', () => {
  it('is true only for setEdgeWaypoints with a gesture', () => {
    expect(mergePolicy(waypoints('e1', 1), { gesture: 'g' })?.isGesture).toBe(true);
    expect(mergePolicy(waypoints('e1', 1))).toBeNull();
    expect(mergePolicy(waypoints('e1', 1), { isFromKeyboard: true })).toBeNull();
    expect(mergePolicy(move('a'), { gesture: 'g' })).toBeNull();
    expect(mergePolicy({ type: 'renameSchema', name: 'R' }, { gesture: 'g' })?.isGesture).toBe(
      false,
    );
  });
});

describe('applyCommand: setEdgeWaypoints', () => {
  const schema = (): SchemaFile =>
    blankSchema({
      name: 'S',
      nodes: [
        { id: 'a', type: 'client', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    });

  it('sets the waypoints of the edge in the layout', () => {
    const next = produce(schema(), (draft) => applyCommand(draft, waypoints('e1', 1, 2)));

    expect(next.layout.edges.e1).toEqual({
      waypoints: [
        { x: 1, y: 0 },
        { x: 2, y: 0 },
      ],
    });
  });

  it('records nothing for the same points: equal list, none to none, none to a missing entry', () => {
    const withPoint = produce(schema(), (draft) => applyCommand(draft, waypoints('e1', 1)));
    const patches = (from: SchemaFile, command: SchemaCommand) =>
      produceWithPatches(from, (draft) => applyCommand(draft, command))[1];

    expect(patches(withPoint, waypoints('e1', 1))).toEqual([]);
    const cleared = produce(withPoint, (draft) => applyCommand(draft, waypoints('e1')));

    expect(cleared.layout.edges.e1).toEqual({ waypoints: [] });
    expect(patches(cleared, waypoints('e1'))).toEqual([]);
    expect(patches(schema(), waypoints('e1'))).toEqual([]);
  });

  it('records a change of count, order or one coordinate', () => {
    const two = produce(schema(), (draft) => applyCommand(draft, waypoints('e1', 1, 2)));
    const patches = (command: SchemaCommand) =>
      produceWithPatches(two, (draft) => applyCommand(draft, command))[1];

    expect(patches(waypoints('e1', 1))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 2, 3))).not.toEqual([]);
    expect(patches(waypoints('e1', 2, 1))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 3))).not.toEqual([]);
    expect(patches(waypoints('e1', 1, 2))).toEqual([]);
  });

  it('passes the errors of the model: not_found and invalid_position', () => {
    expect(() => produce(schema(), (draft) => applyCommand(draft, waypoints('nope', 1)))).toThrow(
      expect.objectContaining({ code: 'not_found' }) as ModelError,
    );
    const bad: SchemaCommand = {
      type: 'setEdgeWaypoints',
      id: 'e1',
      waypoints: [{ x: Number.NaN, y: 0 }],
    };

    expect(() => produce(schema(), (draft) => applyCommand(draft, bad))).toThrow(
      expect.objectContaining({ code: 'invalid_position' }) as ModelError,
    );
  });
});

describe('deleteSelection', () => {
  const schema: SchemaFile = blankSchema({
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
  });

  function sent(target: DeleteTarget, accept = () => true) {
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

  it('takes readonly id lists', () => {
    const nodes: readonly string[] = ['a'];
    const edges: readonly string[] = ['e2'];

    expect(sent({ nodes, edges })).toEqual([
      { type: 'removeSelection', nodes: ['a'], edges: ['e2'] },
    ]);
  });

  it('sends a single command even when it is rejected', () => {
    expect(sent({ nodes: ['a'], edges: ['e2'] }, () => false)).toEqual([
      { type: 'removeSelection', nodes: ['a'], edges: ['e2'] },
    ]);
  });
});

describe('joinQueueMessage with a rename (SSD-813)', () => {
  const rename = (value: unknown): ContractCommand => ({
    type: 'joinQueueMessage',
    edgeId: 'e1',
    contractId: 'a',
    path: ['name'],
    value,
  });
  const graph = {
    nodes: [
      { id: 's', type: 'service', name: 's' },
      { id: 'q', type: 'queue', name: 'q' },
    ],
    edges: [{ id: 'e1', type: 'async', from: { node: 's' }, to: { node: 'q' } }],
  };
  const doc = {
    ...emptyContractsFile('sch_1'),
    edges: { e1: [{ id: 'a', form: 'async', name: 'New', direction: 'forward' }] },
  } as unknown as ContractsFile;

  it('never merges with the entry before or after it', () => {
    expect(mergePolicy(rename('M'))).toBeNull();
  });

  it('judges the value like setContractValue does', () => {
    expect(() => produce(doc, (draft) => applyContractCommand(draft, graph, rename(7)))).toThrow(
      expect.objectContaining({ code: 'invalid_path' }),
    );
    const next = produce(doc, (draft) => applyContractCommand(draft, graph, rename('M')));

    expect(next.edges['e1']).toEqual([{ id: 'a', form: 'async', name: 'M', direction: 'forward' }]);
  });
});
