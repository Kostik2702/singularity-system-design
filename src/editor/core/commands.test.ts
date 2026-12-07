import { describe, expect, it } from 'vitest';
import { mergeKey, type EditorCommand } from './commands';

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
