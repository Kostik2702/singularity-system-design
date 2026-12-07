import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { deleteSelection, mergeKey, type EditorCommand } from './commands';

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
