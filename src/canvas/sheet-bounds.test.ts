import { describe, expect, it } from 'vitest';
import type { SchemaFile } from '../common/types/model/schema/schema';
import { sheetBounds } from './geometry';
import { NODE_HEIGHT } from './metrics';

// two nodes 184 wide, 64 high: x 0..184 and 400..584, both at y 0; the box of the nodes is 584 x 64
function twoNodes(layoutEdges: SchemaFile['layout']['edges'], edgeId = 'e_1'): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_2',
    kind: 'architecture',
    name: 'Bends',
    nodes: [
      { id: 'n_a', type: 'service', name: 'A' },
      { id: 'n_b', type: 'service', name: 'B' },
    ],
    edges: [{ id: edgeId, type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
    layout: { nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 400, y: 0 } }, edges: layoutEdges },
  };
}

describe('sheetBounds', () => {
  it('is the box of the nodes when no bend leaves it', () => {
    const box = { width: 584, height: NODE_HEIGHT };

    expect(sheetBounds(twoNodes({}))).toEqual(box);
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: 300, y: 32 }] } }))).toEqual(box);
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [] } }))).toEqual(box);
  });

  it('a bend outside grows the box evenly around its centre (292, 32)', () => {
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: -100, y: 32 }] } })).width).toBe(784);
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: 900, y: 32 }] } })).width).toBe(1216);
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: 300, y: -300 }] } })).height).toBe(664);
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: 300, y: 500 }] } })).height).toBe(936);
  });

  it('the box takes in the whole line, not only the bends: a detour round a node may leave them behind', () => {
    // the bend is level with the handles and left of A, so the line goes round A, above it and below it,
    // 24 beyond its top and bottom (the handle rings are 6 more): a box of 64 would cut it
    const box = sheetBounds(twoNodes({ e_1: { waypoints: [{ x: -100, y: 32 }] } }));

    expect(box.width).toBe(784);
    expect(box.height).toBe(124);
  });

  it('a bend that the line passes in a straight run adds nothing', () => {
    expect(sheetBounds(twoNodes({ e_1: { waypoints: [{ x: 250, y: 32 }] } }))).toEqual({
      width: 584,
      height: NODE_HEIGHT,
    });
  });

  it('a note is taller than the other nodes', () => {
    const schema = twoNodes({});

    schema.nodes[1] = { id: 'n_b', type: 'note', name: 'B' };
    expect(sheetBounds(schema).height).toBe(88);
  });

  it('reads the bends of an edge called constructor; an edge without an entry of its own has none', () => {
    const far = { waypoints: [{ x: 900, y: 32 }] };

    expect(sheetBounds(twoNodes({ constructor: far }, 'constructor')).width).toBe(1216);
    expect(sheetBounds(twoNodes({}, 'constructor')).width).toBe(584);
    expect(sheetBounds(twoNodes({}, 'toString')).width).toBe(584);
  });

  it('bends of a layout entry without an edge, and of a loop, change nothing', () => {
    const far = { waypoints: [{ x: 900, y: -300 }] };
    const plain = sheetBounds(twoNodes({}));

    expect(sheetBounds(twoNodes({ e_ghost: far }))).toEqual(plain);
    const loop = twoNodes({ e_1: far });

    loop.edges[0]!.to = { node: 'n_a' };
    expect(sheetBounds(loop)).toEqual(plain);
  });

  it('a sheet without nodes has no bounds, whatever its layout holds', () => {
    const empty = twoNodes({ e_1: { waypoints: [{ x: 900, y: 900 }] } });

    empty.nodes = [];
    empty.edges = [];
    expect(sheetBounds(empty)).toEqual({ width: 0, height: 0 });
  });
});
