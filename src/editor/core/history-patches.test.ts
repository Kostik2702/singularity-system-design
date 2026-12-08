import { applyPatches, enablePatches, produceWithPatches, type Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../model';
import { applyCommand } from './commands';
import { packPatches, unpackPatches } from './history-patches';

enablePatches();

const set = (id: string, axis: 'x' | 'y', value: number): Patch => ({
  op: 'replace',
  path: ['layout', 'nodes', id, axis],
  value,
});

describe('packPatches / unpackPatches', () => {
  it('round-trips x/y pairs, a lone x, a lone y and a reversed pair in the same order', () => {
    const patches = [
      set('a', 'x', 1),
      set('a', 'y', 2),
      set('b', 'x', 3),
      set('c', 'y', 4),
      set('d', 'y', 5),
      set('d', 'x', 6),
    ];
    const packed = packPatches(patches);
    expect(packed).toHaveLength(1);
    expect(unpackPatches(packed)).toEqual(patches);
  });

  it('keeps every other patch as it is, in its place, and starts a new run after it', () => {
    const other: Patch = { op: 'add', path: ['layout', 'nodes', 'n'], value: { x: 1, y: 2 } };
    const name: Patch = { op: 'replace', path: ['nodes', 0, 'name'], value: 'X' };
    const patches = [set('a', 'x', 1), set('a', 'y', 2), other, set('b', 'x', 3), name];
    const packed = packPatches(patches);
    expect(packed).toHaveLength(4);
    expect(packed[1]).toBe(other);
    expect(packed[3]).toBe(name);
    expect(unpackPatches(packed)).toEqual(patches);
  });

  it('does not pack what is not a plain replace of a number in a node position', () => {
    const patches: Patch[] = [
      { op: 'replace', path: ['layout', 'nodes', 'a', 'x'], value: 'text' },
      { op: 'remove', path: ['layout', 'nodes', 'a', 'y'] },
      { op: 'replace', path: ['layout', 'edges', 'e', 'x'], value: 1 },
      { op: 'replace', path: ['layout', 'nodes', 'a'], value: { x: 1, y: 2 } },
      { op: 'replace', path: ['layout', 'nodes', 'a', 'z'], value: 1 },
    ];
    expect(packPatches(patches)).toEqual(patches);
  });

  it('keeps the patches of edge waypoints as they are, between runs of positions', () => {
    const wp: Patch = {
      op: 'replace',
      path: ['layout', 'edges', 'e1', 'waypoints'],
      value: [{ x: 1, y: 2 }],
    };
    const added: Patch = { op: 'add', path: ['layout', 'edges', 'e2'], value: { waypoints: [] } };
    const patches = [set('a', 'x', 1), wp, set('a', 'y', 2), added];
    const packed = packPatches(patches);
    expect(packed).toHaveLength(4);
    expect(packed[1]).toBe(wp);
    expect(packed[3]).toBe(added);
    expect(unpackPatches(packed)).toEqual(patches);
  });

  it('an empty list stays empty', () => {
    expect(packPatches([])).toEqual([]);
    expect(unpackPatches([])).toEqual([]);
  });
});

describe('the history entry of setEdgeWaypoints', () => {
  const small = (): SchemaFile => ({
    formatVersion: 1,
    id: 'sch_s',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [
      { id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } },
      { id: 'e2', type: 'http', from: { node: 'b' }, to: { node: 'a' } },
    ],
    layout: { nodes: { a: { x: 1, y: 2 } }, edges: { e2: { waypoints: [{ x: 5, y: 5 }] } } },
  });
  const pts = (...xs: number[]) => xs.map((x) => ({ x, y: x }));

  it.each([
    ['a new layout entry', 'e1', pts(1, 2)],
    ['replacing the waypoints', 'e2', pts(7)],
    ['clearing the waypoints', 'e2', []],
  ])('replays %s forwards and backwards through pack and unpack', (_name, id, waypoints) => {
    const base = small();
    const [next, redo, undo] = produceWithPatches(base, (d) =>
      applyCommand(d, { type: 'setEdgeWaypoints', id, waypoints }),
    );
    expect(redo.length).toBeGreaterThan(0);
    expect(packPatches(redo)).toEqual(redo);
    expect(applyPatches(base, unpackPatches(packPatches(redo)))).toEqual(next);
    expect(applyPatches(next, unpackPatches(packPatches(undo)))).toEqual(base);
  });

  it('undoes back to a missing layout entry, not to an empty one', () => {
    const base = small();
    const [next, , undo] = produceWithPatches(base, (d) =>
      applyCommand(d, { type: 'setEdgeWaypoints', id: 'e1', waypoints: pts(1) }),
    );
    const back = applyPatches(next, unpackPatches(packPatches(undo)));
    expect('e1' in back.layout.edges).toBe(false);
  });
});

const TOTAL = 500;
function bigSchema(): SchemaFile {
  const nodes: SchemaFile['nodes'] = [];
  const layout: SchemaFile['layout'] = { nodes: {}, edges: {} };
  for (let i = 0; i < TOTAL; i++) {
    const id = `n_${i.toString(36).padStart(8, 'k')}`;
    nodes.push({ id, type: 'service', name: `Node ${i}` });
    layout.nodes[id] = { x: (i % 25) * 240, y: Math.floor(i / 25) * 160 };
  }
  return {
    formatVersion: 1,
    id: 'sch_big',
    kind: 'architecture',
    name: 'Big',
    nodes,
    edges: [],
    layout,
  };
}

describe('the history entry of a move of 500 nodes', () => {
  it('weighs at most 50 KB as JSON, a fraction of the raw patches, and replays to the same schema', () => {
    const base = bigSchema();
    const moves = base.nodes.map((n) => ({ id: n.id, x: 1234.5, y: 678.25 }));
    const [next, redo, undo] = produceWithPatches(base, (d) =>
      applyCommand(d, { type: 'moveNodes', moves }),
    );
    const raw = JSON.stringify({ undo, redo }).length;
    const packed = JSON.stringify({ undo: packPatches(undo), redo: packPatches(redo) }).length;
    expect(packed).toBeLessThanOrEqual(50 * 1024);
    expect(packed).toBeLessThan(raw / 3);
    expect(applyPatches(base, unpackPatches(packPatches(redo)))).toEqual(next);
    expect(applyPatches(next, unpackPatches(packPatches(undo)))).toEqual(base);
  });
});
