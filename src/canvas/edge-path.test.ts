import { getSmoothStepPath, Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { EDGE_CORNER_RADIUS, HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH, SNAP_STEP } from './metrics';
import { orthogonalPath, polylineLength } from './edge-path';
import { at } from './fixtures-dom';
import { handleAnchor } from './geometry';

function onlyRightAngles(points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!;
    const end = points[i]!;

    expect(start.x === end.x || start.y === end.y).toBe(true);
    expect(start.x === end.x && start.y === end.y).toBe(false);
  }
}

describe('orthogonalPath', () => {
  it('leaves a right handle horizontally and enters a left handle horizontally, a detour round a bend below the way, not a stub', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 50, 'left') }, [
      { x: 40, y: 80 },
    ]);

    // down to the bend's level, along it past the bend and up into the handle: no dead-end branch
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 24, y: 0 },
      { x: 24, y: 80 },
      { x: 76, y: 80 },
      { x: 76, y: 50 },
      { x: 100, y: 50 },
    ]);
    onlyRightAngles(points);
  });

  it('leaves a bottom handle vertically and enters a top handle vertically', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'bottom'), target: at(100, 200, 'top') }, [
      { x: 60, y: 90 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 0, y: 90 },
      { x: 100, y: 90 },
      { x: 100, y: 200 },
    ]);
    onlyRightAngles(points);
  });

  it('turns first between two bends: the first leg is perpendicular to the one before', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(300, 200, 'left') }, [
      { x: 50, y: 50 },
      { x: 150, y: 120 },
    ]);

    // 1st stretch ends on a vertical leg, so the 2nd starts horizontal (to x 150, y 50); the plain line
    // keeps the rules, so it is the one drawn
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 150, y: 50 },
      { x: 150, y: 200 },
      { x: 300, y: 200 },
    ]);
    onlyRightAngles(points);
  });

  it('draws a single straight leg between points that share an axis', () => {
    const { points, path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 0, 'left') },
      [{ x: 50, y: 0 }],
    );

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 100 0');
  });

  it('leaves no zero-length leg for repeated or coinciding points', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 100 },
      { x: 100, y: 100 },
    ]);
    onlyRightAngles(points);
  });

  it('handles a bend on the handle itself and a bend on the other handle', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 0, 'left') }, [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
  });

  it('puts the name at the middle of the polyline by length', () => {
    // legs of 50, 100 and 50: the middle, 100 along, is the middle of the long leg
    const { labelX, labelY } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [
        { x: 50, y: 0 },
        { x: 50, y: 100 },
      ],
    );

    expect([labelX, labelY]).toEqual([50, 50]);
  });

  it('puts the name at the start of an empty line', () => {
    const { labelX, labelY } = orthogonalPath(
      { source: at(7, 9, 'right'), target: at(7, 9, 'left') },
      [],
    );

    expect([labelX, labelY]).toEqual([7, 9]);
  });

  it('keeps the bends in place when the source moves: only the first stretch changes', () => {
    const bends = [
      { x: 200, y: 60 },
      { x: 200, y: 300 },
    ];
    const target = at(500, 300, 'left');
    const before = orthogonalPath({ source: at(0, 0, 'right'), target }, bends).points;
    const after = orthogonalPath({ source: at(0, 40, 'right'), target }, bends).points;
    // everything from the first bend on is the same
    const tail = (points: Point[]) =>
      points.slice(points.findIndex((point) => point.x === 200 && point.y === 60));

    expect(tail(after)).toEqual(tail(before));
    expect(after[0]).toEqual({ x: 0, y: 40 });
    expect(before[0]).toEqual({ x: 0, y: 0 });
  });

  it('is a plain right-angled connection without bends: out of the handle, across, into the handle', () => {
    expect(
      orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 50, 'left') }, []).points,
    ).toEqual([
      { x: 0, y: 0 },
      { x: 76, y: 0 },
      { x: 76, y: 50 },
      { x: 100, y: 50 },
    ]);
  });
});

describe('orthogonalPath corner rounding', () => {
  const radius = 10;
  const noNaN = (path: string) => expect(path).not.toMatch(/NaN|Infinity/);

  it('rounds a corner with a Q curve through the corner point, r short on both legs', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 50, y: 50 }],
      radius,
    );

    // (0,0) -> (50,0) -> (50,100) -> (100,100)
    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('keeps the sharp corners without a radius', () => {
    const { path } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 50 },
    ]);

    expect(path).toBe('M 0 0 L 50 0 L 50 100 L 100 100');
  });

  it('rounds in every direction and keeps the straight legs horizontal or vertical', () => {
    const { path } = orthogonalPath(
      { source: at(100, 100, 'left'), target: at(0, 0, 'right') },
      [{ x: 50, y: 50 }],
      radius,
    );

    expect(path).toBe('M 100 100 L 60 100 Q 50 100 50 90 L 50 10 Q 50 0 40 0 L 0 0');
  });

  it('limits the radius to half of a short leg', () => {
    // the middle leg is 8 long: r becomes 4 on both of its corners
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 8, 'left') },
      [{ x: 50, y: 4 }],
      radius,
    );

    expect(path).toBe('M 0 0 L 46 0 Q 50 0 50 4 L 50 4 Q 50 8 54 8 L 100 8');
    noNaN(path);
  });

  it('uses the shorter of two neighbours, not the longer one', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 6, y: 50 }],
      radius,
    );

    // first leg is 6 long: r is 3 at the first corner
    expect(path.startsWith('M 0 0 L 3 0 Q 6 0 6 3')).toBe(true);
  });

  it('draws a bend inside the target node without NaN: through it, and into the handle from outside', () => {
    const source = at(0, 0, 'right');
    const target = at(100, 0, 'left');
    const bend = { x: 150, y: 0 };
    const { path, points } = orthogonalPath({ source, target }, [bend], radius);

    // no line avoids the node and passes the bend, so the node is not kept clear; the rest of the rules hold
    expect(violations(points, source, target, [bend], [])).toEqual([]);
    noNaN(path);
  });

  it('draws a turn back over the same leg as a sharp corner, without NaN, when the ends are on one point', () => {
    const { path, points } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(0, 0, 'left') },
      [{ x: 150, y: 0 }],
      radius,
    );

    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 150, y: 0 },
      { x: 0, y: 0 },
    ]);
    expect(path).toBe('M 0 0 L 150 0 L 0 0');
    noNaN(path);
  });

  it('gives no NaN for coinciding points and a bend on a handle', () => {
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 0 },
        { x: 50, y: 100 },
        { x: 100, y: 100 },
      ],
      radius,
    );

    expect(path).toBe('M 0 0 L 40 0 Q 50 0 50 10 L 50 90 Q 50 100 60 100 L 100 100');
  });

  it('puts the name at the middle of the straight polyline, as with sharp corners', () => {
    const bends = [{ x: 50, y: 50 }];
    const sharp = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      bends,
    );
    const round = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      bends,
      radius,
    );

    expect([round.labelX, round.labelY]).toEqual([sharp.labelX, sharp.labelY]);
  });

  it('is byte for byte the path of getSmoothStepPath without bends: the explicit radius is its default', () => {
    const base = {
      sourceX: 10,
      sourceY: 20,
      sourcePosition: Position.Right,
      targetX: 210,
      targetY: 120,
      targetPosition: Position.Left,
    };

    expect(getSmoothStepPath({ ...base, borderRadius: EDGE_CORNER_RADIUS })).toEqual(
      getSmoothStepPath(base),
    );
  });

  it('the rounded path of an edge with bends is the smoothstep corner form', () => {
    // a smoothstep with a step in the middle: the corner at (110,20) is L before, Q through the corner
    const [smooth] = getSmoothStepPath({
      sourceX: 0,
      sourceY: 0,
      sourcePosition: Position.Right,
      targetX: 100,
      targetY: 100,
      targetPosition: Position.Left,
      borderRadius: EDGE_CORNER_RADIUS,
    });
    const { path } = orthogonalPath(
      { source: at(0, 0, 'right'), target: at(100, 100, 'left') },
      [{ x: 50, y: 50 }],
      EDGE_CORNER_RADIUS,
    );

    expect(path.replace(/\s+/g, '')).toBe(smooth.replace(/\s+/g, '').replace(/,/g, ''));
  });
});

describe('polylineLength', () => {
  it('is 0 for no point and for one point', () => {
    expect(polylineLength([])).toBe(0);
    expect(polylineLength([{ x: 5, y: 5 }])).toBe(0);
  });

  it('adds up the horizontal and vertical legs', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 40 },
        { x: 60, y: 40 },
      ]),
    ).toBe(180);
  });

  it('counts a leg that runs back as its length, not as a step back', () => {
    expect(
      polylineLength([
        { x: 0, y: 0 },
        { x: 50, y: 0 },
        { x: 0, y: 0 },
      ]),
    ).toBe(100);
  });

  it('is the length of the line orthogonalPath draws', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 100, 'left') }, [
      { x: 50, y: 50 },
    ]);

    expect(polylineLength(points)).toBe(
      points.slice(1).reduce((sum, point, i) => {
        const previous = points[i]!;

        return sum + Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y);
      }, 0),
    );
    expect(polylineLength(points)).toBe(200);
  });
});

type Side = PathAnchor['side'];
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const HEADING: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** The node a handle belongs to, a plain rectangle: the line must not go through its inside. */
function nodeRect(corner: Point) {
  return {
    left: corner.x,
    top: corner.y,
    right: corner.x + NODE_WIDTH,
    bottom: corner.y + NODE_HEIGHT,
  };
}

function legDirection(left: Point, right: Point): Point {
  return { x: Math.sign(right.x - left.x), y: Math.sign(right.y - left.y) };
}

/** Everything the rules of the line say about `points`; the list of what is broken, empty when nothing is. */
function violations(
  points: readonly Point[],
  source: PathAnchor,
  target: PathAnchor,
  bends: readonly Point[],
  rects: readonly ReturnType<typeof nodeRect>[],
): string[] {
  const broken: string[] = [];
  const legs = points.slice(1).map((point, i) => [points[i]!, point] as const);

  if (!legs.every(([start, end]) => (start.x === end.x) !== (start.y === end.y))) {
    broken.push('not right-angled');
  }

  const out = HEADING[source.side];
  const first = legs[0];

  if (first === undefined || JSON.stringify(legDirection(...first)) !== JSON.stringify(out)) {
    broken.push('P1: does not leave the source outwards');
  }

  const into = { x: -HEADING[target.side].x, y: -HEADING[target.side].y };
  const last = legs[legs.length - 1];

  if (last === undefined || JSON.stringify(legDirection(...last)) !== JSON.stringify(into)) {
    broken.push('P1: does not enter the target from outside');
  }

  for (let i = 1; i < legs.length; i++) {
    const before = legDirection(...legs[i - 1]!);
    const now = legDirection(...legs[i]!);

    if (before.x === -now.x && before.y === -now.y) {
      broken.push('P3: turns back');
    }
  }

  for (let i = 0; i < legs.length; i++) {
    for (let index = i + 1; index < legs.length; index++) {
      const [legStart, second] = legs[i]!;
      const [third, fourth] = legs[index]!;
      const sameRow = legStart.y === second.y && third.y === fourth.y && legStart.y === third.y;
      const sameColumn = legStart.x === second.x && third.x === fourth.x && legStart.x === third.x;
      let shared = 0;

      if (sameRow) {
        shared =
          Math.min(Math.max(legStart.x, second.x), Math.max(third.x, fourth.x)) -
          Math.max(Math.min(legStart.x, second.x), Math.min(third.x, fourth.x));
      } else if (sameColumn) {
        shared =
          Math.min(Math.max(legStart.y, second.y), Math.max(third.y, fourth.y)) -
          Math.max(Math.min(legStart.y, second.y), Math.min(third.y, fourth.y));
      }

      if (shared > 0) {
        broken.push('P3: a stretch is drawn twice');
      }
    }
  }

  for (const bend of bends) {
    const on = legs.some(
      ([start, end]) =>
        bend.x >= Math.min(start.x, end.x) &&
        bend.x <= Math.max(start.x, end.x) &&
        bend.y >= Math.min(start.y, end.y) &&
        bend.y <= Math.max(start.y, end.y),
    );

    if (!on) {
      broken.push(`P4: bend ${bend.x},${bend.y} is not on the line`);
    }
  }

  for (const rect of rects) {
    for (const [start, end] of legs) {
      const inside =
        Math.max(start.x, end.x) > rect.left &&
        Math.min(start.x, end.x) < rect.right &&
        Math.max(start.y, end.y) > rect.top &&
        Math.min(start.y, end.y) < rect.bottom;

      if (inside) {
        broken.push('P2: goes through a node');
      }
    }
  }

  return broken;
}

describe('orthogonalPath rules, whatever the bend and the nodes are', () => {
  const sourceCorner: Point = { x: 0, y: 0 };
  // the other node: beside, diagonal, above and below
  const targetCorners: Point[] = [
    { x: 480, y: 0 },
    { x: 480, y: 300 },
    { x: 0, y: 300 },
    { x: -480, y: 300 },
    { x: -480, y: 0 },
    { x: -480, y: -300 },
    { x: 0, y: -300 },
    { x: 480, y: -300 },
  ];
  const half = HANDLE_SIZE / 2;
  const inside = (rect: ReturnType<typeof nodeRect>, point: Point, room = 0) =>
    point.x > rect.left - half - room &&
    point.x < rect.right + half + room &&
    point.y > rect.top - half - room &&
    point.y < rect.bottom + half + room;

  function bendsAround(point: Point, target: Point): Point[] {
    const mid = { x: (point.x + target.x) / 2, y: (point.y + target.y) / 2 };
    const out: Point[] = [];

    for (const distance of [0, 120, 360]) {
      for (const dx of [-1, 0, 1]) {
        for (const dy of [-1, 0, 1]) {
          out.push({ x: mid.x + dx * distance, y: mid.y + dy * distance });
        }
      }
    }

    // exactly on the axis of a handle, and 200 away from it
    for (const edge of [point, target]) {
      out.push({ x: edge.x, y: mid.y }, { x: mid.x, y: edge.y });

      for (const [dx, dy] of [
        [200, 0],
        [-200, 0],
        [0, 200],
        [0, -200],
        [200, 200],
        [-200, -200],
      ]) {
        out.push({ x: edge.x + dx!, y: edge.y + dy! }, { x: mid.x + dx!, y: mid.y + dy! });
      }
    }

    return out;
  }

  it('B-02: a bend above and to the right of the target does not take the line through the node; the arrow points into it', () => {
    const client = { x: 108, y: 168 };
    const service = { x: 456, y: 324 };
    const source = handleAnchor(client, 'right' as never);
    const target = handleAnchor(service, 'left' as never);
    const bend = { x: 756, y: 252 };
    const { points } = orthogonalPath({ source, target }, [bend]);

    expect(
      violations(points, source, target, [bend], [nodeRect(client), nodeRect(service)]),
    ).toEqual([]);
    // the last leg comes from the left, from outside the node, into the left handle
    expect(points[points.length - 2]!.y).toBe(target.y);
    expect(points[points.length - 2]!.x).toBeLessThan(target.x);
    expect(points[points.length - 1]).toEqual({ x: target.x, y: target.y });
  });

  it('B-03: a bend 200 to the side of a straight vertical line makes the shortest detour, not a dead-end branch', () => {
    const upper = { x: 408, y: 168 };
    const lower = { x: 408, y: 432 };
    const source = handleAnchor(upper, 'bottom' as never);
    const target = handleAnchor(lower, 'top' as never);
    const bend = { x: source.x + 200, y: 276 };
    const { points } = orthogonalPath({ source, target }, [bend]);

    expect(violations(points, source, target, [bend], [nodeRect(upper), nodeRect(lower)])).toEqual(
      [],
    );
    expect(points[0]).toEqual({ x: source.x, y: source.y });
    expect(points[points.length - 1]).toEqual({ x: target.x, y: target.y });
    // 200 out and 200 back, and the way between the handles once: nothing shorter reaches the bend
    expect(polylineLength(points)).toBe(target.y - source.y + 400);
  });

  it('keeps P1 to P4 with two bends, in either order, wherever they are outside the nodes', () => {
    const broken: string[] = [];
    let tried = 0;

    for (const targetCorner of [targetCorners[1]!, targetCorners[4]!, targetCorners[6]!]) {
      for (const sourceSide of SIDES) {
        for (const targetSide of SIDES) {
          const source = handleAnchor(sourceCorner, sourceSide as never);
          const target = handleAnchor(targetCorner, targetSide as never);
          const rects = [nodeRect(sourceCorner), nodeRect(targetCorner)];
          const mid = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };
          const spots = [
            { x: mid.x, y: mid.y },
            { x: mid.x + 200, y: mid.y - 60 },
            { x: mid.x - 200, y: mid.y + 60 },
            { x: source.x, y: mid.y + 150 },
            { x: target.x + 120, y: target.y },
            { x: source.x + 24, y: source.y },
            { x: target.x, y: target.y - 24 },
          ].filter((point) => !rects.some((rect) => inside(rect, point)));

          for (const spot of spots) {
            for (const otherSpot of spots) {
              if (spot === otherSpot) {
                continue;
              }

              tried++;
              const { points } = orthogonalPath({ source, target }, [spot, otherSpot]);

              for (const what of violations(points, source, target, [spot, otherSpot], rects)) {
                broken.push(
                  `${what}: target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide} bends ${spot.x},${spot.y} ${otherSpot.x},${otherSpot.y}`,
                );
              }
            }
          }
        }
      }
    }

    expect(tried).toBeGreaterThan(1000);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });

  it('two nodes 12 apart side by side have their facing handles on one point: there is no line to draw', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'left' as never);
    const target = handleAnchor({ x: -NODE_WIDTH - 12, y: 0 }, 'right' as never);

    expect([target.x, target.y]).toEqual([source.x, source.y]);
  });

  it('keeps P1 to P4 with three bends', () => {
    const broken: string[] = [];
    let tried = 0;
    // bends on a 300 px lattice round both nodes, three at a time in a fixed spread of orders
    const lattice: Point[] = [];

    for (let x = -600; x <= 900; x += 300) {
      for (let y = -480; y <= 600; y += 360) {
        lattice.push({ x, y });
      }
    }

    const targetCorner = targetCorners[1]!;
    const rects = [nodeRect(sourceCorner), nodeRect(targetCorner)];
    const free = lattice.filter((point) => !rects.some((rect) => inside(rect, point)));

    for (const sourceSide of SIDES) {
      for (const targetSide of SIDES) {
        const source = handleAnchor(sourceCorner, sourceSide as never);
        const target = handleAnchor(targetCorner, targetSide as never);

        for (let i = 0; i < free.length; i++) {
          const bends = [
            free[i]!,
            free[(i * 7 + 3) % free.length]!,
            free[(i * 5 + 11) % free.length]!,
          ];

          tried++;
          const { points } = orthogonalPath({ source, target }, bends);

          for (const what of violations(points, source, target, bends, rects)) {
            broken.push(`${what}: ${sourceSide}->${targetSide} bends ${JSON.stringify(bends)}`);
          }
        }
      }
    }

    expect(tried).toBeGreaterThan(300);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });

  it('finds the way between two nodes 24 to 48 apart side by side, a bend above them (the middle line of the gap)', () => {
    const broken: string[] = [];

    for (const gap of [24, 32, 36, 48]) {
      const sourceNode = { x: 0, y: 0 };
      const targetNode = { x: -NODE_WIDTH - gap, y: 0 };
      const source = handleAnchor(sourceNode, 'left' as never);
      const target = handleAnchor(targetNode, 'right' as never);

      for (const bend of [
        { x: 72, y: -516 },
        { x: -96, y: -120 },
        { x: -300, y: 240 },
      ]) {
        const { points } = orthogonalPath({ source, target }, [bend]);

        for (const what of violations(
          points,
          source,
          target,
          [bend],
          [nodeRect(sourceNode), nodeRect(targetNode)],
        )) {
          broken.push(`${what}: gap ${gap} bend ${bend.x},${bend.y}`);
        }
      }
    }

    expect(broken).toEqual([]);
  });

  it('keeps P1 to P4 for every pair of sides, position of the nodes and bend', () => {
    const broken: string[] = [];
    let tried = 0;

    for (const targetCorner of targetCorners) {
      for (const sourceSide of SIDES) {
        for (const targetSide of SIDES) {
          const source = handleAnchor(sourceCorner, sourceSide as never);
          const target = handleAnchor(targetCorner, targetSide as never);
          const rects = [nodeRect(sourceCorner), nodeRect(targetCorner)];

          for (const bend of bendsAround(source, target)) {
            if (rects.some((rect) => inside(rect, bend))) {
              continue;
            }

            tried++;
            const { points } = orthogonalPath({ source, target }, [bend]);

            for (const what of violations(points, source, target, [bend], rects)) {
              broken.push(
                `${what}: target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide} bend ${bend.x},${bend.y}`,
              );
            }
          }
        }
      }
    }

    expect(tried).toBeGreaterThan(3000);
    expect(broken.slice(0, 40), `${broken.length} broken of ${tried}`).toEqual([]);
  });
});

describe('orthogonalPath when the search runs out of its steps (SSD-381)', () => {
  const sourceCorner: Point = { x: 0, y: 0 };

  // two inputs from the SSD-363 report (S3-3), the source node at 0,0: each of them used up the 20000
  // steps of the search that keeps the nodes in the way and was then drawn through the target node
  it.each([
    [
      'left -> right, target 192,288',
      'left',
      'right',
      { x: 192, y: 288 },
      [
        { x: 336, y: -216 },
        { x: 324, y: 528 },
        { x: 300, y: -684 },
      ],
    ],
    [
      'right -> top, target 588,84',
      'right',
      'top',
      { x: 588, y: 84 },
      [
        { x: 696, y: 468 },
        { x: 696, y: -372 },
        { x: 660, y: 204 },
      ],
    ],
  ] as const)(
    '%s: the line keeps P1 to P4, in particular it does not go through a node',
    (_name, sourceSide, targetSide, targetCorner, bends) => {
      const source = handleAnchor(sourceCorner, sourceSide as never);
      const target = handleAnchor(targetCorner, targetSide as never);
      const { points } = orthogonalPath({ source, target }, bends);
      const found = violations(points, source, target, bends, [
        nodeRect(sourceCorner),
        nodeRect(targetCorner),
      ]);

      expect(found).toEqual([]);
    },
  );

  // two inputs where the searches that keep the nodes in the way give up (the step limit, or the 16
  // searches with lanes) before they have a line that does not run over itself: the first way found is
  // drawn, so P3 may not hold, the rest has to
  it.each([
    [
      'left -> top, target -180,-96',
      'left',
      'top',
      { x: -180, y: -96 },
      [
        { x: 732, y: 12 },
        { x: 12, y: -12 },
      ],
    ],
    [
      'bottom -> right, target -204,0',
      'bottom',
      'right',
      { x: -204, y: 0 },
      [
        { x: -96, y: -180 },
        { x: 132, y: 432 },
        { x: 108, y: -60 },
      ],
    ],
  ] as const)(
    '%s: the line that is drawn when the search gives up keeps P1, P2 and P4',
    (_name, sourceSide, targetSide, targetCorner, bends) => {
      const source = handleAnchor(sourceCorner, sourceSide as never);
      const target = handleAnchor(targetCorner, targetSide as never);
      const { points } = orthogonalPath({ source, target }, bends);
      const found = violations(points, source, target, bends, [
        nodeRect(sourceCorner),
        nodeRect(targetCorner),
      ]);

      expect(found.filter((what) => !what.startsWith('P3'))).toEqual([]);
    },
  );
});

describe('orthogonalPath with the nodes closer than a handle ring (SSD-386)', () => {
  const sourceCorner: Point = { x: 0, y: 0 };

  // Nodes snap to 12, so two nodes side by side are 8 apart (the width 184 is not a multiple of 12):
  // the rings of the handles, 6 on each side, overlap, and no line keeps a ring on each side clear. The
  // line goes round both nodes, as long as it has to, and never through one.
  it.each([
    ['right -> left, target 192,0', 'right', 'left', { x: 192, y: 0 }, []],
    ['bottom -> top, target 0,72', 'bottom', 'top', { x: 0, y: 72 }, []],
    [
      'right -> right, target -192,24, a bend',
      'right',
      'right',
      { x: -192, y: 24 },
      [{ x: 96, y: -96 }],
    ],
    [
      'top -> bottom, target 24,-72, two bends',
      'top',
      'bottom',
      { x: 24, y: -72 },
      [
        { x: -120, y: -24 },
        { x: 300, y: -36 },
      ],
    ],
    [
      'left -> left, target 192,0, a bend in a ring',
      'left',
      'left',
      { x: 192, y: 0 },
      [{ x: 190, y: -3 }],
    ],
  ] as const)(
    '%s: the line keeps P1 to P4, in particular it does not go through a node',
    (_name, sourceSide, targetSide, targetCorner, bends) => {
      const source = handleAnchor(sourceCorner, sourceSide as never);
      const target = handleAnchor(targetCorner, targetSide as never);
      const { points } = orthogonalPath({ source, target }, bends);
      const found = violations(points, source, target, bends, [
        nodeRect(sourceCorner),
        nodeRect(targetCorner),
      ]);

      expect(found).toEqual([]);
    },
  );

  it('goes out past the end of the gap between two nodes 8 apart and back into it, not through them', () => {
    const source = handleAnchor(sourceCorner, 'bottom' as never);
    const target = handleAnchor({ x: 0, y: 72 }, 'top' as never);
    const { points } = orthogonalPath({ source, target }, []);

    expect(points.map((point) => `${point.x},${point.y}`).join(' ')).toBe(
      '92,70 92,71 208,71 208,65 92,65 92,66',
    );
  });

  it('keeps P1 to P4 for every side pair and every place of the other node that snaps, 0 or 1 bend', () => {
    const broken: string[] = [];
    let tried = 0;

    for (let x = -192; x <= 192; x += 12) {
      for (let y = -72; y <= 72; y += 12) {
        // the rings overlap, the nodes do not
        if (Math.abs(x) < NODE_WIDTH && Math.abs(y) < NODE_HEIGHT) {
          continue;
        }

        const targetCorner = { x, y };
        const rects = [nodeRect(sourceCorner), nodeRect(targetCorner)];

        for (const sourceSide of SIDES) {
          for (const targetSide of SIDES) {
            const source = handleAnchor(sourceCorner, sourceSide as never);
            const target = handleAnchor(targetCorner, targetSide as never);
            const mid = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };

            for (const bends of [
              [],
              [{ x: mid.x + 120, y: mid.y - 96 }],
              [{ x: source.x - 96, y: source.y + 96 }],
              [{ x: target.x + 24, y: target.y - 120 }],
            ]) {
              if (
                bends.some((bend) =>
                  rects.some(
                    (rect) =>
                      bend.x > rect.left &&
                      bend.x < rect.right &&
                      bend.y > rect.top &&
                      bend.y < rect.bottom,
                  ),
                )
              ) {
                continue;
              }

              tried++;
              const { points } = orthogonalPath({ source, target }, bends);

              for (const what of violations(points, source, target, bends, rects)) {
                broken.push(
                  `${what}: target ${x},${y} ${sourceSide}->${targetSide} bends ${JSON.stringify(bends)}`,
                );
              }
            }
          }
        }
      }
    }

    expect(tried).toBeGreaterThan(5000);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });
});

describe('orthogonalPath when the steps of one line run out round the bodies (SSD-396)', () => {
  const sourceCorner: Point = { x: 0, y: 0 };
  const route = (
    sourceSide: string,
    targetSide: string,
    targetCorner: Point,
    bends: readonly Point[],
  ) => {
    const source = handleAnchor(sourceCorner, sourceSide as never);
    const target = handleAnchor(targetCorner, targetSide as never);
    const { points } = orthogonalPath({ source, target }, bends);
    const found = violations(points, source, target, bends, [
      nodeRect(sourceCorner),
      nodeRect(targetCorner),
    ]);

    return { found, line: points.map((point) => `${point.x},${point.y}`).join(' ') };
  };

  // Seven or eight bends scattered over the sheet, nodes 8 apart or a bend in the way: the searches that
  // keep the nodes in the way, and the search with nothing in the way, use up MOST_LINE_STEPS (60000)
  // together, so the search round the bodies has no step left and the line is the one that has no way
  // round: through the node. Without the limit the search goes on and finds a line outside the nodes
  // (every P1 to P4 holds), so this line is how the limit shows.
  it('with no step left for the search round the bodies the line stays the open one, through the nodes', () => {
    const { found, line } = route('right', 'bottom', { x: 48, y: -72 }, [
      { x: -228, y: -276 },
      { x: -468, y: -24 },
      { x: 252, y: -240 },
      { x: 192, y: 288 },
      { x: 456, y: -180 },
      { x: 12, y: -252 },
      { x: -480, y: -312 },
      { x: 252, y: 96 },
    ]);

    expect(found.some((what) => what.startsWith('P2'))).toBe(true);
    expect(line).toBe(
      '190,32 -228,32 -228,-276 -468,-276 -468,-24 252,-24 252,-240 192,-240 192,288 456,288 456,-180 12,-180 12,-252 -480,-252 -480,-312 252,-312 252,96 140,96 140,-2',
    );
  });

  // The search round the bodies is cut off at the steps that are left of the 60000: the first way it found
  // is drawn. It runs over itself (P3), and with a larger limit the search goes on and finds a way that
  // does not, so a limit that is raised changes the line.
  it.each([
    [
      'top -> bottom, target -192,156',
      'top',
      'bottom',
      { x: -192, y: 156 },
      [
        { x: -24, y: 156 },
        { x: -396, y: -108 },
        { x: -36, y: 156 },
        { x: -12, y: -72 },
      ],
      '92,-6 92,-24 -24,-24 -24,156 -216,156 -216,-108 -396,-108 -396,156 -24,156 -24,-72 -4,-72 -4,244 -100,244 -100,226',
    ],
    [
      'bottom -> top, target 228,36',
      'bottom',
      'top',
      { x: 228, y: 36 },
      [
        { x: -468, y: 312 },
        { x: -396, y: -300 },
        { x: -216, y: 312 },
        { x: -132, y: -72 },
        { x: 228, y: 84 },
        { x: -288, y: 312 },
      ],
      '92,70 92,312 -468,312 -468,-300 -216,-300 -216,312 -132,312 -132,-72 228,-72 228,124 -288,124 -288,312 208,312 208,12 320,12 320,30',
    ],
  ] as const)(
    '%s: the way found before the steps ran out is drawn, as it is',
    (_name, sourceSide, targetSide, targetCorner, bends, expected) => {
      const { found, line } = route(sourceSide, targetSide, targetCorner, bends);

      expect(found.every((what) => what.startsWith('P3'))).toBe(true);
      expect(found.length).toBeGreaterThan(0);
      expect(line).toBe(expected);
    },
  );

  // Neither the search without lanes nor the one with lanes finds a line that does not run over itself
  // inside the steps: the first way the last of them found (`round.plain`) is drawn, and not the open line,
  // which goes through a node. P2 is worth more than P3.
  it.each([
    [
      'top -> bottom, target -192,156',
      'top',
      'bottom',
      { x: -192, y: 156 },
      [
        { x: -24, y: 156 },
        { x: -396, y: -108 },
        { x: -36, y: 156 },
        { x: -12, y: -72 },
      ],
    ],
    [
      'top -> left, target -180,-72',
      'top',
      'left',
      { x: -180, y: -72 },
      [
        { x: -108, y: 144 },
        { x: -300, y: 48 },
        { x: 84, y: 0 },
        { x: 216, y: -120 },
        { x: -84, y: -348 },
        { x: 84, y: 0 },
      ],
    ],
    [
      'bottom -> top, target 60,72',
      'bottom',
      'top',
      { x: 60, y: 72 },
      [
        { x: 252, y: 132 },
        { x: -288, y: 216 },
        { x: -348, y: -48 },
        { x: 420, y: -276 },
        { x: 132, y: 204 },
        { x: 252, y: 120 },
        { x: 444, y: -324 },
      ],
    ],
  ] as const)(
    '%s: with no line from the lanes the line keeps out of the nodes, P3 is what it gives up',
    (_name, sourceSide, targetSide, targetCorner, bends) => {
      const { found } = route(sourceSide, targetSide, targetCorner, bends);

      expect(found.filter((what) => !what.startsWith('P3'))).toEqual([]);
    },
  );
});

/** The line drawn before UX-02, by the turn rule alone (`git show 136b6f9:src/canvas/edge-path.ts`). */
function plainLine(source: PathAnchor, target: PathAnchor, bends: readonly Point[]): Point[] {
  const across = (side: Side) => side === 'left' || side === 'right';
  const stops = [source, ...bends, target];
  const raw: Point[] = [{ x: source.x, y: source.y }];
  let horizontal = across(source.side);

  for (let i = 1; i < stops.length; i++) {
    const previous = stops[i - 1]!;
    const end = stops[i]!;

    if (previous.x !== end.x && previous.y !== end.y) {
      const firstTurn = () => {
        if (i === stops.length - 1) {
          return !across(target.side);
        }

        if (i === 1) {
          return across(source.side);
        }

        return !horizontal;
      };

      const first = firstTurn();

      raw.push(first ? { x: end.x, y: previous.y } : { x: previous.x, y: end.y });
      horizontal = !first;
    } else if (previous.x !== end.x) {
      horizontal = true;
    } else if (previous.y !== end.y) {
      horizontal = false;
    }

    raw.push({ x: end.x, y: end.y });
  }

  const distinct = raw.filter(
    (point, i) => i === 0 || point.x !== raw[i - 1]!.x || point.y !== raw[i - 1]!.y,
  );
  const out: Point[] = [];

  distinct.forEach((point, i) => {
    const previous = out[out.length - 1];
    const next = distinct[i + 1];
    const straight =
      previous !== undefined &&
      next !== undefined &&
      ((previous.x === point.x &&
        point.x === next.x &&
        (point.y - previous.y) * (next.y - point.y) > 0) ||
        (previous.y === point.y &&
          point.y === next.y &&
          (point.x - previous.x) * (next.x - point.x) > 0));

    if (!straight) {
      out.push(point);
    }
  });

  return out;
}

describe('orthogonalPath keeps every line that already kept the rules (criterion 9)', () => {
  const node = (x: number, y: number, side: Side) => handleAnchor({ x, y }, side as never);

  // the scenarios of tests/e2e/editor/edge-waypoints-snapshot.spec.ts and
  // tests/e2e/export/edge-waypoints-export.spec.ts (W1-W4): the lines are the ones drawn before UX-02
  it.each([
    [
      'snapshot',
      node(96, 120, 'right'),
      node(576, 360, 'left'),
      [
        { x: 336, y: 96 },
        { x: 408, y: 288 },
        { x: 480, y: 288 },
      ],
      '286,152 336,152 336,96 408,96 408,288 480,288 480,392 570,392',
    ],
    [
      'export W1',
      node(0, 0, 'right'),
      node(480, 0, 'left'),
      [
        { x: 240, y: -600 },
        { x: 424, y: -600 },
      ],
      '190,32 240,32 240,-600 424,-600 424,32 474,32',
    ],
    [
      'export W2',
      node(0, 0, 'right'),
      node(480, 0, 'left'),
      [
        { x: 240, y: 700 },
        { x: 424, y: 700 },
      ],
      '190,32 240,32 240,700 424,700 424,32 474,32',
    ],
    [
      'export W3',
      node(0, 0, 'bottom'),
      node(0, 400, 'top'),
      [
        { x: -600, y: 160 },
        { x: -600, y: 304 },
      ],
      '92,70 92,160 -600,160 -600,304 92,304 92,394',
    ],
    [
      'export W4',
      node(0, 0, 'bottom'),
      node(0, 400, 'top'),
      [
        { x: 800, y: 160 },
        { x: 800, y: 304 },
      ],
      '92,70 92,160 800,160 800,304 92,304 92,394',
    ],
  ])('%s', (_name, source, target, bends, line) => {
    const { points } = orthogonalPath({ source, target }, bends);

    expect(points.map((point) => `${point.x},${point.y}`).join(' ')).toBe(line);
    expect(points).toEqual(plainLine(source, target, bends));
  });

  it('draws the old line, point for point, wherever it keeps P1 to P4, and another only where it does not', () => {
    let kept = 0;
    let redrawn = 0;
    const changed: string[] = [];

    for (const corner of [
      { x: 480, y: 0 },
      { x: 480, y: 300 },
      { x: 0, y: 300 },
      { x: -480, y: -300 },
    ]) {
      for (const sourceSide of SIDES) {
        for (const targetSide of SIDES) {
          const source = node(0, 0, sourceSide);
          const target = node(corner.x, corner.y, targetSide);
          const rects = [nodeRect({ x: 0, y: 0 }), nodeRect(corner)];

          for (let x = -720; x <= 1200; x += 120) {
            for (let y = -480; y <= 840; y += 120) {
              const bends = [{ x, y }];
              const old = plainLine(source, target, bends);

              if (violations(old, source, target, bends, rects).length > 0) {
                redrawn++;
                continue;
              }

              kept++;
              const { points } = orthogonalPath({ source, target }, bends);

              if (JSON.stringify(points) !== JSON.stringify(old)) {
                changed.push(`${sourceSide}->${targetSide} ${corner.x},${corner.y} bend ${x},${y}`);
              }
            }
          }
        }
      }
    }

    // both kinds are in the set: the check is not empty either way
    expect(kept).toBeGreaterThan(1000);
    expect(redrawn).toBeGreaterThan(1000);
    expect(changed.slice(0, 20), `${changed.length} of ${kept}`).toEqual([]);
  });
});

/**
 * The pairs of legs that run side by side, closer than a grid step, in opposite directions, with a stretch
 * of the way in common (the "hairpin" of SSD-380): the line goes out along one and comes back along the
 * other, 2 px away. Legs on one line (gap 0) are P3, not this.
 */
function hairpins(points: readonly Point[]): string[] {
  const found: string[] = [];

  for (let i = 1; i < points.length; i++) {
    for (let index = i + 1; index < points.length; index++) {
      const [first, second, third, fourth] = [
        points[i - 1]!,
        points[i]!,
        points[index - 1]!,
        points[index]!,
      ];
      // `across` is the axis the two legs are spread on, `along` the one they run on
      let across: 'x' | 'y' | null = null;

      if (first.y === second.y && third.y === fourth.y) {
        across = 'y';
      } else if (first.x === second.x && third.x === fourth.x) {
        across = 'x';
      }

      if (across === null) {
        continue;
      }

      const along = across === 'y' ? 'x' : 'y';
      const gap = Math.abs(first[across] - third[across]);
      const shared =
        Math.min(Math.max(first[along], second[along]), Math.max(third[along], fourth[along])) -
        Math.max(Math.min(first[along], second[along]), Math.min(third[along], fourth[along]));
      const opposite =
        Math.sign(second[along] - first[along]) === -Math.sign(fourth[along] - third[along]);

      if (gap > 0 && gap < SNAP_STEP && shared > 0 && opposite) {
        found.push(`${across} ${first[across]}/${third[across]}`);
      }
    }
  }

  return found;
}

/** How many pairs of legs that do not follow one another cross at a point inside both of them (SSD-436). */
function crossings(points: readonly Point[]): number {
  let count = 0;

  for (let i = 1; i < points.length; i++) {
    for (let index = i + 2; index < points.length; index++) {
      const [first, second, third, fourth] = [
        points[i - 1]!,
        points[i]!,
        points[index - 1]!,
        points[index]!,
      ];
      const [h0, h1, v0, v1] =
        first.y === second.y ? [first, second, third, fourth] : [third, fourth, first, second];

      if (
        h0.y === h1.y &&
        v0.x === v1.x &&
        v0.x > Math.min(h0.x, h1.x) &&
        v0.x < Math.max(h0.x, h1.x) &&
        h0.y > Math.min(v0.y, v1.y) &&
        h0.y < Math.max(v0.y, v1.y)
      ) {
        count++;
      }
    }
  }

  return count;
}

describe('orthogonalPath does not go out and back along two legs closer than a grid step (SSD-380)', () => {
  const lineOf = (points: readonly Point[]) =>
    points.map((point) => `${point.x},${point.y}`).join(' ');

  // WIT-4: a bend at 240 and a way round the target that went up along 238 and came down along 240
  it('a bend 2 px from the line round the target: the way up keeps a grid step from the way down', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: 24, y: 384 }, 'bottom' as never);
    const bends = [{ x: 240, y: -540 }];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(hairpins(points)).toEqual([]);
    expect(
      violations(points, source, target, bends, [
        nodeRect({ x: 0, y: 0 }),
        nodeRect({ x: 24, y: 384 }),
      ]),
    ).toEqual([]);
    // the way up moved 10 px away from the way down, the bend is on the line as before
    expect(lineOf(points)).toBe('190,32 228,32 228,-540 240,-540 240,478 116,478 116,454');
  });

  // WIT-5: the export test of a bend at 900,-300 on the sample sheet: the way back past the nodes ran
  // along 212 beside the way out along 214, for the 60 px of the gap between the nodes
  it('a bend far above the gap between two nodes: the way back past the nodes is a grid step from the way out', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: 240, y: 0 }, 'left' as never);
    const bends = [{ x: 900, y: -300 }];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(hairpins(points)).toEqual([]);
    expect(
      violations(points, source, target, bends, [
        nodeRect({ x: 0, y: 0 }),
        nodeRect({ x: 240, y: 0 }),
      ]),
    ).toEqual([]);
    expect(lineOf(points)).toBe(
      '190,32 214,32 214,-30 900,-30 900,-300 202,-300 202,56 214,56 214,32 234,32',
    );
  });

  // The class: a bend anywhere beside nodes that have room gives a line without a hairpin, wherever it is
  // more than a grid step from the lines through the handles (nearer, the line has to pass the bend and
  // the handle's own line, and may keep them a few px apart: the bend wins over the step).
  // SSD-514: ~19.8k orthogonalPath calls, 0.9-1.2 s alone or in the full suite, 3.5-3.8 s with 3x more busy
  // processes than cores, against the default 5 s. 12 s is 3x the worst of those; the sample is not thinned.
  it('no hairpin for a bend more than a grid step from the lines through the handles, round nodes with room', () => {
    const sourceCorner: Point = { x: 0, y: 0 };
    const cases: [Point, Side, Side][] = [
      [{ x: 240, y: 0 }, 'right', 'left'],
      [{ x: 24, y: 384 }, 'right', 'bottom'],
      [{ x: 480, y: 300 }, 'right', 'left'],
      [{ x: 0, y: 300 }, 'bottom', 'top'],
      [{ x: 480, y: 300 }, 'bottom', 'top'],
      [{ x: -480, y: -300 }, 'top', 'bottom'],
    ];
    const found: string[] = [];
    let tried = 0;

    for (const [corner, sourceSide, targetSide] of cases) {
      const source = handleAnchor(sourceCorner, sourceSide as never);
      const target = handleAnchor(corner, targetSide as never);
      const rects = [nodeRect(sourceCorner), nodeRect(corner)];

      for (let x = -900; x <= 1200; x += 36) {
        for (let y = -900; y <= 1200; y += 36) {
          const near = [source.x, target.x].some((endX) => Math.abs(x - endX) <= SNAP_STEP);
          const level = [source.y, target.y].some((endY) => Math.abs(y - endY) <= SNAP_STEP);

          if (near || level) {
            continue;
          }

          if (
            rects.some(
              (rect) =>
                x > rect.left - 24 &&
                x < rect.right + 24 &&
                y > rect.top - 24 &&
                y < rect.bottom + 24,
            )
          ) {
            continue;
          }

          tried++;
          const { points } = orthogonalPath({ source, target }, [{ x, y }]);

          if (hairpins(points).length > 0) {
            found.push(
              `${sourceSide}->${targetSide} ${corner.x},${corner.y} bend ${x},${y}: ${lineOf(points)}`,
            );
          }
        }
      }
    }

    expect(tried).toBeGreaterThan(10000);
    expect(found.slice(0, 5), `${found.length} of ${tried}`).toEqual([]);
  }, 12_000);

  it('the oracle sees the witnesses of the old line (it is not blind)', () => {
    expect(hairpins(pointsOf('190,32 238,32 238,-540 240,-540 240,478 116,478 116,454'))).toEqual([
      'x 238/240',
    ]);
    expect(
      hairpins(
        pointsOf('190,32 214,32 214,-30 900,-30 900,-300 212,-300 212,56 214,56 214,32 234,32'),
      ),
    ).toEqual(['x 214/212', 'x 212/214']);
    // a grid step apart is not a hairpin; legs one on the other are P3, not this
    expect(hairpins(pointsOf('0,0 0,100 12,100 12,0'))).toEqual([]);
    expect(hairpins(pointsOf('0,0 0,100 0,50'))).toEqual([]);
  });

  // SSD-436: the line the search gives here crosses itself twice; the leg moved off the hairpin made it four
  it('the leg is not moved off a hairpin when that makes the line cross itself more often', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: -481, y: -55 }, 'left' as never);
    const bends = [
      { x: -152.5, y: -15.5 },
      { x: 193, y: 11 },
    ];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(crossings(points)).toBe(2);
    // the legs 193 and 190 stay a hairpin: the step would cost two more crossings
    expect(hairpins(points)).not.toEqual([]);
  });

  it('the oracle counts crossings of legs that do not follow one another', () => {
    // a plus: the first and the third leg cross; legs that follow one another and legs that only touch do not
    expect(crossings(pointsOf('0,0 20,0 20,20 10,20 10,-10'))).toBe(1);
    expect(crossings(pointsOf('0,0 20,0 20,20 0,20'))).toBe(0);
    expect(crossings(pointsOf('0,0 20,0 20,20 10,20 10,0'))).toBe(0);
  });

  // SSD-445: the bend 12,32 is inside the target, so the line is looked for with nothing in the way: down
  // x 12, out along y 70 to the bend 4 px lower, and back along y 74. Moving the way out up to 62 gives the
  // shorter line, but takes it through the body of the target (y 0 to 64), so the way back moves down to 82
  it('a leg is not moved off a hairpin into the body of a node, though the line would be shorter', () => {
    const target = handleAnchor({ x: 0, y: 0 }, 'bottom' as never);
    const bends = [
      { x: 12, y: 32 },
      { x: -160, y: 74 },
    ];
    const { points } = orthogonalPath({ source: at(12, -100, 'bottom'), target }, bends);

    expect(lineOf(points)).toBe('12,-100 12,70 -160,70 -160,82 92,82 92,70');
  });

  /**
   * SSD-445: a line that goes down x 12 and comes back up x 4, 8 px away, past a target handle `reach` px
   * to the right of x 0, whose last leg runs from x -20. The bend 12,-20 keeps the way down where it is, so
   * only the way back can be moved: to x 0, a grid step from the way down. Drawn here for a handle on the
   * left side of the target and turned for the other sides, so that the last leg ends in the handle at its
   * right, left, lower and upper end.
   */
  const pastTheHandle = (side: Side, reach: number) => {
    const turn = (point: Point): Point => {
      const turned: Record<Side, Point> = {
        left: point,
        right: { x: -point.x, y: point.y },
        top: { x: point.y, y: point.x },
        bottom: { x: point.y, y: -point.x },
      };

      return turned[side];
    };

    const bends = pointsOf('4,-60 12,-20 4,60 -20,-60').map(turn);
    const from = turn({ x: 4, y: -100 });
    const to = turn({ x: reach, y: 0 });
    const source = at(from.x, from.y, side === 'left' || side === 'right' ? 'bottom' : 'right');

    return {
      drawn: lineOf(orthogonalPath({ source, target: at(to.x, to.y, side) }, bends).points),
      turned: (line: string) => lineOf(pointsOf(line).map(turn)),
    };
  };

  it.each(SIDES)(
    'a leg moved off a hairpin may touch the end of the line in the %s handle: a T is not a crossing',
    (side) => {
      const { drawn, turned } = pastTheHandle(side, 0);

      expect(drawn).toBe(turned('4,-100 4,-60 12,-60 12,60 0,60 0,-60 -20,-60 -20,0 0,0'));
    },
  );

  it.each(SIDES)(
    'a leg is not moved off a hairpin across the last leg into the %s handle: a plus is a crossing',
    (side) => {
      // the handle is 2 px farther: x 0 is now inside the last leg, so the way back stays on x 4
      const { drawn, turned } = pastTheHandle(side, 2);

      expect(drawn).toBe(turned('4,-100 4,-60 12,-60 12,60 4,60 4,-60 -20,-60 -20,0 2,0'));
    },
  );

  it('two bends a hair apart keep both of them on the line: the line does not give up a bend for the step', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: 24, y: 384 }, 'bottom' as never);
    const bends = [
      { x: 238, y: -540 },
      { x: 240, y: -540 },
    ];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(
      violations(points, source, target, bends, [
        nodeRect({ x: 0, y: 0 }),
        nodeRect({ x: 24, y: 384 }),
      ]),
    ).toEqual([]);
  });
});

function pointsOf(line: string): Point[] {
  return line.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);

    return { x: x!, y: y! };
  });
}
