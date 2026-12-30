import { getSmoothStepPath, type Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { orthogonalPath } from '@/canvas/edge-path/edge-path';
import { at } from '@/canvas/testing/fixtures-dom';
import { handleAnchor } from '@/canvas/geometry';
import { SNAP_STEP, WAYPOINT_LARGE_STEP } from '@/canvas/metrics';
import {
  insertedWaypoints,
  movedWaypoint,
  nudgedWaypoint,
  snapPoint,
  withoutWaypoint,
} from './waypoint-edit';

const SOURCE = at(184, 32, 'right');
const TARGET = at(240, 32, 'left');

describe('movedWaypoint / withoutWaypoint', () => {
  const bends = [
    { x: 1, y: 2 },
    { x: 3, y: 4 },
  ];

  it('changes only the bend at the index, and does not touch the list it was given', () => {
    expect(movedWaypoint(bends, 1, { x: 9, y: 9 })).toEqual([bends[0], { x: 9, y: 9 }]);
    expect(bends[1]).toEqual({ x: 3, y: 4 });
  });

  it('leaves the list as it is for an index that is not in it', () => {
    expect(movedWaypoint(bends, 5, { x: 9, y: 9 })).toEqual(bends);
    expect(withoutWaypoint(bends, 5)).toEqual(bends);
  });

  it('drops the bend at the index and keeps the order of the rest', () => {
    expect(withoutWaypoint(bends, 0)).toEqual([{ x: 3, y: 4 }]);
    expect(withoutWaypoint([{ x: 1, y: 1 }], 0)).toEqual([]);
  });
});

describe('snapPoint', () => {
  it('snaps both axes to the grid, and never gives -0', () => {
    expect(snapPoint({ x: 100, y: 100 })).toEqual({ x: 96, y: 96 });
    expect(Object.is(snapPoint({ x: -1, y: 0 }).x, 0)).toBe(true);
  });
});

describe('nudgedWaypoint', () => {
  it.each([
    ['ArrowRight', false, { x: 12, y: 0 }],
    ['ArrowLeft', false, { x: -12, y: 0 }],
    ['ArrowDown', false, { x: 0, y: 12 }],
    ['ArrowUp', false, { x: 0, y: -12 }],
    ['ArrowRight', true, { x: WAYPOINT_LARGE_STEP, y: 0 }],
    ['ArrowUp', true, { x: 0, y: -WAYPOINT_LARGE_STEP }],
  ])('%s (large: %s) moves a bend on the grid by one step', (key, isLarge, expected) => {
    expect(nudgedWaypoint({ x: 0, y: 0 }, key, { isLarge })).toEqual(expected);
  });

  it('is a multiple of the grid step, and four of them', () => {
    expect(WAYPOINT_LARGE_STEP).toBe(4 * SNAP_STEP);
  });

  it('moves a bend that is off the grid forward by something, and leaves the other axis alone', () => {
    for (const x of [97, 101, 105, 107, 110]) {
      const moved = nudgedWaypoint({ x, y: 75 }, 'ArrowRight', { isLarge: false });

      expect(moved?.y).toBe(75);
      expect(moved?.x).toBeGreaterThan(x);
      expect((moved?.x ?? 1) % SNAP_STEP).toBe(0);
      const back = nudgedWaypoint({ x, y: 75 }, 'ArrowLeft', { isLarge: false });

      expect(back?.x).toBeLessThan(x);
    }
  });

  it('is null for a key that is not an arrow', () => {
    expect(nudgedWaypoint({ x: 0, y: 0 }, 'a', { isLarge: false })).toBeNull();
    expect(nudgedWaypoint({ x: 0, y: 0 }, 'Delete', { isLarge: true })).toBeNull();
  });
});

describe('insertedWaypoints', () => {
  it('puts the first bend on the line, snapped along it', () => {
    expect(insertedWaypoints({ source: SOURCE, target: TARGET }, [], { x: 205, y: 40 })).toEqual([
      { x: 204, y: 32 },
    ]);
  });

  it('keeps the new bend inside the leg it was put on', () => {
    expect(insertedWaypoints({ source: SOURCE, target: TARGET }, [], { x: 900, y: 32 })).toEqual([
      { x: 240, y: 32 },
    ]);
    expect(insertedWaypoints({ source: SOURCE, target: TARGET }, [], { x: -900, y: 32 })).toEqual([
      { x: 184, y: 32 },
    ]);
  });

  it('goes to the leg that is nearest to the point, on a bent line', () => {
    const bends = [
      { x: 192, y: 72 },
      { x: 216, y: 72 },
    ];

    // The vertical leg at x 192 from y 32 to y 72
    expect(insertedWaypoints({ source: SOURCE, target: TARGET }, bends, { x: 195, y: 49 })).toEqual(
      [{ x: 192, y: 48 }, bends[0], bends[1]],
    );
  });

  it('puts the bend into the list where it lies, and leaves the line as it was', () => {
    const bends = [
      { x: 192, y: 72 },
      { x: 216, y: 72 },
    ];
    const before = orthogonalPath({ source: SOURCE, target: TARGET }, bends).points;
    const next = insertedWaypoints({ source: SOURCE, target: TARGET }, bends, { x: 205, y: 70 });

    expect(next).toEqual([bends[0], { x: 204, y: 72 }, bends[1]]);
    expect(orthogonalPath({ source: SOURCE, target: TARGET }, next ?? []).points).toEqual(before);
  });

  it('adds one bend, and does not change the list it was given', () => {
    const bends = [{ x: 192, y: 72 }];
    const copy = structuredClone(bends);

    expect(
      insertedWaypoints({ source: SOURCE, target: TARGET }, bends, { x: 200, y: 50 }),
    ).toHaveLength(2);
    expect(bends).toEqual(copy);
  });

  it('is null when the line has no leg to put a bend on', () => {
    expect(
      insertedWaypoints({ source: at(0, 0, 'right'), target: at(0, 0, 'left') }, [{ x: 0, y: 0 }], {
        x: 5,
        y: 5,
      }),
    ).toBeNull();
  });
});

/** The corners of the line the sheet draws for an edge without bends, read from React Flow's own path. */
function drawnCorners(source: PathAnchor, target: PathAnchor) {
  const [path] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: source.side as Position,
    targetX: target.x,
    targetY: target.y,
    targetPosition: target.side as Position,
    borderRadius: 0,
  });
  const numbers = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const all: { x: number; y: number }[] = [];

  for (let i = 0; i < numbers.length; i += 2) {
    const point = { x: numbers[i]!, y: numbers[i + 1]! };
    const last = all[all.length - 1];

    const isRepeated = last !== undefined && last.x === point.x && last.y === point.y;

    if (!isRepeated) {
      all.push(point);
    }
  }

  return all.filter((point, i) => isCorner(all[i - 1], point, all[i + 1]));
}

/** Whether the line turns at `point`; the two ends count as corners. */
function isCorner(previous: Point | undefined, point: Point, next: Point | undefined): boolean {
  if (previous === undefined || next === undefined) {
    return true;
  }

  const isOnUpright = previous.x === point.x && point.x === next.x;
  const isOnLevel = previous.y === point.y && point.y === next.y;

  return !isOnUpright && !isOnLevel;
}

function isBetween(value: number, first: number, second: number): boolean {
  return value >= Math.min(first, second) && value <= Math.max(first, second);
}

function isOnLeg(point: Point, start: Point, end: Point): boolean {
  const isOnUpright = start.x === end.x && point.x === end.x && isBetween(point.y, start.y, end.y);
  const isOnLevel = start.y === end.y && point.y === end.y && isBetween(point.x, start.x, end.x);

  return isOnUpright || isOnLevel;
}

function isOnLine(line: readonly Point[], point: Point): boolean {
  return line.some((corner, index) => {
    const previous = line[index - 1];

    return previous !== undefined && isOnLeg(point, previous, corner);
  });
}

/** A click a few pixels beside each leg, as a real one is, at three places along it. */
function legClicks(line: readonly Point[]) {
  return line.slice(1).flatMap((end, index) => {
    const start = line[index]!;

    return [0.15, 0.5, 0.85].map((ratio) => ({
      label: `leg ${index + 1} t ${ratio}`,
      click: {
        x: start.x + (end.x - start.x) * ratio + 3,
        y: start.y + (end.y - start.y) * ratio + 3,
      },
    }));
  });
}

/** A click on each leg long enough to be clicked. */
function longLegClicks(line: readonly Point[]) {
  return line.slice(1).flatMap((end, index) => {
    const start = line[index]!;

    if (Math.abs(start.x - end.x) + Math.abs(start.y - end.y) < 2) {
      return [];
    }

    const click = { x: start.x + (end.x - start.x) * 0.4, y: start.y + (end.y - start.y) * 0.4 };

    return [{ leg: index + 1, click }];
  });
}

/** Every pair of handle sides, with the target on two sides of the source, each with three sets of bends. */
function shapeCases() {
  const sides = ['top', 'right', 'bottom', 'left'] as const;
  const corners = [
    { x: 480, y: 300 },
    { x: -480, y: -300 },
  ];
  const bendSets = [
    [{ x: 720, y: -240 }],
    [
      { x: 240, y: -360 },
      { x: -360, y: 120 },
    ],
    [
      { x: 600, y: 600 },
      { x: 240, y: 120 },
    ],
  ];
  const sidePairs = sides.flatMap((from) => sides.map((to) => ({ from, to })));

  return corners.flatMap((corner) =>
    sidePairs.flatMap(({ from, to }) =>
      bendSets.map((bends) => ({
        name: `${from}->${to} ${corner.x},${corner.y}`,
        source: handleAnchor({ x: 0, y: 0 }, from as never),
        target: handleAnchor(corner, to as never),
        bends,
      })),
    ),
  );
}

describe('insertedWaypoints on an edge without bends', () => {
  const forms: [string, PathAnchor, PathAnchor][] = [
    ['straight', at(184, 32, 'right'), at(240, 32, 'left')],
    ['straight vertical', at(100, 100, 'bottom'), at(100, 300, 'top')],
    ['Z, horizontal', at(358, 200, 'right'), at(606, 524, 'left')],
    ['Z, horizontal, up and back', at(606, 524, 'left'), at(358, 200, 'right')],
    ['Z, vertical', at(100, 100, 'bottom'), at(300, 400, 'top')],
    ['Z, vertical, up', at(300, 400, 'top'), at(100, 100, 'bottom')],
    ['L, down then right', at(358, 200, 'bottom'), at(606, 524, 'left')],
    ['L, right then down', at(358, 200, 'right'), at(606, 524, 'top')],
  ];

  const formRows = forms.map(([name, source, target]) => [name, { source, target }] as const);

  it.each(formRows)(
    '%s: a double click on any leg keeps the line and puts the bend on it',
    (_, { source, target }) => {
      const drawn = drawnCorners(source, target);

      expect(drawn.length).toBeGreaterThan(1);

      for (const { click, label } of legClicks(drawn)) {
        const next = insertedWaypoints({ source, target }, [], click);

        expect(next, label).not.toBeNull();
        expect(orthogonalPath({ source, target }, next ?? []).points, label).toEqual(drawn);

        for (const point of next ?? []) {
          expect(isOnLine(drawn, point)).toBe(true);
        }
      }
    },
  );

  it('puts one bend, where the click is projected, on the middle leg of a Z (the reported case)', () => {
    const source = at(358, 200, 'right');
    const target = at(606, 524, 'left');

    expect(insertedWaypoints({ source, target }, [], { x: 482, y: 276.8 })).toEqual([
      { x: 482, y: 276 },
    ]);
  });

  it('puts one bend on an L when it can, and keeps the line', () => {
    const source = at(358, 200, 'bottom');
    const target = at(606, 524, 'left');

    expect(insertedWaypoints({ source, target }, [], { x: 358, y: 300 })).toEqual([
      { x: 358, y: 300 },
    ]);
  });
});

describe('insertedWaypoints on an edge with bends: a double click does not change the line', () => {
  const nodeA = { x: 408, y: 168 };
  const nodeB = { x: 408, y: 432 };
  const scenarios: [string, PathAnchor, PathAnchor, Point[]][] = [
    [
      'two bends beside the nodes',
      SOURCE,
      TARGET,
      [
        { x: 192, y: 72 },
        { x: 216, y: 72 },
      ],
    ],
    [
      'a Z with a bend on its middle leg',
      at(358, 200, 'right'),
      at(606, 524, 'left'),
      [{ x: 482, y: 276 }],
    ],
    [
      'two bends, each on a straight run',
      at(0, 0, 'right'),
      at(300, 200, 'left'),
      [
        { x: 48, y: 48 },
        { x: 144, y: 120 },
      ],
    ],
    [
      'B-02: a bend above and to the right of the target',
      handleAnchor({ x: 108, y: 168 }, 'right' as never),
      handleAnchor({ x: 456, y: 324 }, 'left' as never),
      [{ x: 756, y: 252 }],
    ],
    [
      'B-03: a bend 200 to the side of a vertical line (a detour)',
      handleAnchor(nodeA, 'bottom' as never),
      handleAnchor(nodeB, 'top' as never),
      [{ x: 700, y: 276 }],
    ],
  ];

  const scenarioRows = scenarios.map(
    ([name, source, target, bends]) => [name, { source, target, bends }] as const,
  );

  it.each(scenarioRows)('%s', (_name, { source, target, bends }) => {
    const before = orthogonalPath({ source, target }, bends).points;

    expect(before.length).toBeGreaterThan(2);

    for (const { click, label } of legClicks(before)) {
      const next = insertedWaypoints({ source, target }, bends, click);

      expect(isOrderKept(next ?? [], bends), label).toBe(true);
      expect(next!.length, label).toBeGreaterThan(bends.length);
      expect(orthogonalPath({ source, target }, next ?? []).points, label).toEqual(before);
    }
  });

  it('adds just the one bend where the line keeps its shape through it', () => {
    // The plain line of a Z keeps the rules: a bend on its middle leg is all it takes
    const source = at(358, 200, 'right');
    const target = at(606, 524, 'left');
    const bends = [{ x: 482, y: 276 }];

    expect(insertedWaypoints({ source, target }, bends, { x: 485, y: 420 })).toEqual([
      { x: 482, y: 276 },
      { x: 482, y: 420 },
    ]);
  });

  it('pins the line with as few of its corners as it needs when one bend would let another line be drawn', () => {
    // B-03: the detour turns 24 below the source; a bend on its first leg alone would let the plain
    // line through it (turning at the level of the bend) be drawn instead
    const source = handleAnchor(nodeA, 'bottom' as never);
    const target = handleAnchor(nodeB, 'top' as never);
    const bends = [{ x: 700, y: 276 }];
    const before = orthogonalPath({ source, target }, bends).points;
    const next = insertedWaypoints({ source, target }, bends, { x: 503, y: 250 });

    expect(next).not.toBeNull();
    expect(next![0]).toEqual({ x: 500, y: 252 });
    expect(orthogonalPath({ source, target }, next!).points).toEqual(before);
    // Fewer than all the corners of the line (four) with the new bend and the old one
    expect(next!.length).toBeLessThan(before.length - 2 + 2);
  });

  it('WIT-1 (SSD-363): a click on the leg just under a top handle that a far bend loops round', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'top' as never);
    const target = handleAnchor({ x: 60, y: -312 }, 'bottom' as never);
    const bends = [{ x: -492, y: -396 }];
    const before = orthogonalPath({ source, target }, bends).points;
    const next = insertedWaypoints({ source, target }, bends, { x: 43.29676102460211, y: -242 });

    expect(next).not.toBeNull();
    expect(orthogonalPath({ source, target }, next!).points).toEqual(before);
  });

  it('keeps the shape for a click on any leg, whatever the sides, the nodes and the bends', () => {
    const changed: string[] = [];
    let clicks = 0;

    for (const { name, source, target, bends } of shapeCases()) {
      const before = orthogonalPath({ source, target }, bends).points;

      for (const { click, leg } of longLegClicks(before)) {
        const next = insertedWaypoints({ source, target }, bends, click) ?? [];
        const after = orthogonalPath({ source, target }, next).points;

        clicks++;

        if (!isOrderKept(next, bends) || JSON.stringify(after) !== JSON.stringify(before)) {
          changed.push(`${name} leg ${leg}`);
        }
      }
    }

    expect(clicks).toBeGreaterThan(400);
    expect(changed.slice(0, 20), `${changed.length} of ${clicks}`).toEqual([]);
  }, 20_000);
});

/** Whether `list` has every point of `bends` in it, in the same order. */
function isOrderKept(list: readonly Point[], bends: readonly Point[]): boolean {
  let index = 0;

  for (const point of list) {
    if (index < bends.length && point.x === bends[index]!.x && point.y === bends[index]!.y) {
      index++;
    }
  }

  return index === bends.length;
}

describe('bends and the limit of the sheet', () => {
  const limitRows = [
    { x: 7980, key: 'ArrowRight', isLarge: false, expected: 7992 },
    { x: 7992, key: 'ArrowRight', isLarge: true, expected: 7992 },
    { x: 8000, key: 'ArrowRight', isLarge: false, expected: 7992 },
    { x: -7968, key: 'ArrowLeft', isLarge: true, expected: -7992 },
  ];

  for (const { x, key, isLarge, expected } of limitRows) {
    it(`a key takes a bend at x = ${x} no further than the limit (${key})`, () => {
      expect(nudgedWaypoint({ x, y: 0 }, key, { isLarge })).toEqual({ x: expected, y: 0 });
    });
  }

  it('a key across brings a bend from beyond to the limit', () => {
    expect(nudgedWaypoint({ x: 15000, y: 300 }, 'ArrowDown', { isLarge: false })).toEqual({
      x: 7992,
      y: 312,
    });
  });

  it('a new bend on a line beyond the limit is one bend at the limit, with the corners in it', () => {
    const source = at(15190, 9032, 'right');
    const target = at(15594, 9632, 'left');

    expect(insertedWaypoints({ source, target }, [], { x: 15392, y: 9332 })).toEqual([
      { x: 7992, y: 7992 },
    ]);
  });

  it('a new bend beyond the limit stands at it, and the bends there were stay', () => {
    const source = at(15190, 32, 'right');
    const target = at(15594, 32, 'left');
    const had = [{ x: 15396, y: 300 }];

    expect(insertedWaypoints({ source, target }, had, { x: 15480, y: 300 })).toEqual(
      expect.arrayContaining([had[0]!]),
    );

    for (const waypoint of insertedWaypoints({ source, target }, had, { x: 15480, y: 300 })!) {
      if (waypoint.x !== had[0]!.x) {
        expect(Math.max(Math.abs(waypoint.x), Math.abs(waypoint.y))).toBeLessThan(7993);
      }
    }
  });

  it('a new bend does not land on a bend that is at the limit already', () => {
    const source = at(15190, 9032, 'right');
    const target = at(15594, 9632, 'left');
    const had = [{ x: 7992, y: 7992 }];
    const next = insertedWaypoints({ source, target }, had, { x: 15594, y: 9332 })!;

    expect(next.filter((point) => point.x === 7992 && point.y === 7992)).toHaveLength(1);
  });
});
