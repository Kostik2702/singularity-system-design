import { describe, expect, it } from 'vitest';
import { abcSchema, blankSchema } from '@/model/fixtures';
import { SHEET_LAST, SHEET_LIMIT, SNAP_STEP } from './metrics';
import { clampPoint, countBeyondLimit, limitedMoves } from './sheet-limit';

function move(
  { x: fromX, y: fromY }: { x: number; y: number },
  { x: targetX, y: targetY }: { x: number; y: number },
) {
  return {
    from: { x: fromX, y: fromY },
    to: { x: targetX, y: targetY },
  };
}

describe('the limit of the sheet', () => {
  it('is 8000, and its last place on the grid is 7992', () => {
    expect(SHEET_LIMIT).toBe(8000);
    expect(SHEET_LAST).toBe(7992);
    expect(SHEET_LAST % SNAP_STEP).toBe(0);
  });

  it('brings a point inside it on each axis', () => {
    expect(clampPoint({ x: 8004, y: -9000 })).toEqual({ x: 7992, y: -7992 });
    expect(clampPoint({ x: 7992, y: -7992 })).toEqual({ x: 7992, y: -7992 });
  });
});

describe('limitedMoves', () => {
  it.each([
    [
      'a move inside is as asked',
      move({ x: 0, y: 0 }, { x: 7992, y: -7992 }),
      { x: 7992, y: -7992 },
    ],
    [
      'a move past it stops at the last place',
      move({ x: 7800, y: 0 }, { x: 10800, y: -9000 }),
      { x: 7992, y: -7992 },
    ],
    [
      '8000 is not beyond: an axis that does not move stays',
      move({ x: 8000, y: 0 }, { x: 8000, y: 12 }),
      {
        x: 8000,
        y: 12,
      },
    ],
    [
      '-8000 is not beyond: an axis that does not move stays',
      move({ x: -8000, y: 0 }, { x: -8000, y: 12 }),
      { x: -8000, y: 12 },
    ],
    [
      '8000 pushed outward goes to the last place',
      move({ x: 8000, y: 0 }, { x: 8016, y: 0 }),
      { x: 7992, y: 0 },
    ],
    [
      '8000 pushed inward goes where it is asked',
      move({ x: 8000, y: 0 }, { x: 7980, y: 0 }),
      { x: 7980, y: 0 },
    ],
    [
      'beyond on an axis it was not moved along',
      move({ x: 20004, y: 120 }, { x: 20004, y: 132 }),
      {
        x: 7992,
        y: 132,
      },
    ],
    [
      'beyond and put back where it was',
      move({ x: -8004, y: 0 }, { x: -8004, y: 0 }),
      { x: -7992, y: 0 },
    ],
  ])('%s', (_name, one, expected) => {
    expect(limitedMoves([one])).toEqual([expected]);
  });

  it('stops a group as one, each axis on its own', () => {
    expect(
      limitedMoves([
        move({ x: 7800, y: 0 }, { x: 10800, y: 600 }),
        move({ x: 7500, y: 120 }, { x: 10500, y: 720 }),
        move({ x: 7200, y: 240 }, { x: 10200, y: 840 }),
      ]),
    ).toEqual([
      { x: 7992, y: 600 },
      { x: 7692, y: 720 },
      { x: 7392, y: 840 },
    ]);
    expect(
      limitedMoves([
        move({ x: -7800, y: 0 }, { x: -9000, y: 0 }),
        move({ x: 0, y: 0 }, { x: -1200, y: 0 }),
      ]),
    ).toEqual([
      { x: -7992, y: 0 },
      { x: -192, y: 0 },
    ]);
  });

  it('is not held by a node that stood beyond, which goes to the limit itself', () => {
    expect(
      limitedMoves([
        move({ x: 20004, y: 0 }, { x: 20016, y: 0 }),
        move({ x: 600, y: 0 }, { x: 612, y: 0 }),
      ]),
    ).toEqual([
      { x: 7992, y: 0 },
      { x: 612, y: 0 },
    ]);
  });

  it('keeps the distances of a group that a move brings inside', () => {
    expect(
      limitedMoves([
        move({ x: 9000, y: 0 }, { x: 7800, y: 0 }),
        move({ x: 8400, y: 0 }, { x: 7200, y: 0 }),
        move({ x: 600, y: 120 }, { x: -600, y: 120 }),
      ]),
    ).toEqual([
      { x: 7800, y: 0 },
      { x: 7200, y: 0 },
      { x: -600, y: 120 },
    ]);
  });
});

describe('countBeyondLimit', () => {
  const at = (x: number, y: number) =>
    blankSchema({
      nodes: [{ id: 'a', type: 'service', name: 'A' }],
      layout: { nodes: { a: { x, y } }, edges: {} },
    });

  it.each([
    [8000, 8000, 0],
    [-8000, -8000, 0],
    [8001, 0, 1],
    [-8001, 0, 1],
    [0, 8001, 1],
    [0, -8001, 1],
    [9000, -9000, 1],
  ])('a node at %i, %i counts %i', (x, y, count) => {
    expect(countBeyondLimit(at(x, y))).toBe(count);
  });

  it('an empty schema and a node without a place count nothing', () => {
    expect(countBeyondLimit(blankSchema())).toBe(0);
    expect(countBeyondLimit(blankSchema({ nodes: [{ id: 'a', type: 'db', name: 'A' }] }))).toBe(0);
  });

  it('counts nodes and bends together, each once', () => {
    const schema = abcSchema();

    schema.layout.nodes.a = { x: 9000, y: 9000 };
    schema.layout.edges.e2 = {
      waypoints: [
        { x: 15000, y: 300 },
        { x: 8000, y: -8000 },
        { x: 0, y: -12000 },
      ],
    };
    expect(countBeyondLimit(schema)).toBe(3);
  });

  it('leaves out the bends of a loop and of a layout entry without an edge', () => {
    const schema = abcSchema();

    schema.edges.push({ id: 'loop', type: 'http', from: { node: 'a' }, to: { node: 'a' } });
    schema.layout.edges.loop = { waypoints: [{ x: 20000, y: 0 }] };
    schema.layout.edges.gone = { waypoints: [{ x: 20000, y: 0 }] };
    schema.layout.nodes.gone = { x: 20000, y: 0 };
    expect(countBeyondLimit(schema)).toBe(0);
  });
});
