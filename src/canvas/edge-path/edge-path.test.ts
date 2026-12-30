import { getSmoothStepPath, Position } from '@xyflow/react';
import { describe, expect, it } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';
import {
  EDGE_CORNER_RADIUS,
  HANDLE_SIZE,
  NODE_HEIGHT,
  NODE_WIDTH,
  SNAP_STEP,
} from '@/canvas/metrics';
import { at } from '@/canvas/testing/fixtures-dom';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath, polylineLength } from './edge-path';

function expectRightAngles(points: readonly Point[]) {
  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1]!;
    const end = points[i]!;

    expect(start.x === end.x || start.y === end.y).toBe(true);
    expect(start.x === end.x && start.y === end.y).toBe(false);
  }
}

function manhattanLength(points: readonly Point[]): number {
  let length = 0;

  for (let i = 1; i < points.length; i++) {
    const [previous, point] = [points[i - 1]!, points[i]!];

    length += Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y);
  }

  return length;
}

describe('orthogonalPath', () => {
  it('leaves a right handle horizontally and enters a left handle horizontally, a detour round a bend below the way, not a stub', () => {
    const { points } = orthogonalPath({ source: at(0, 0, 'right'), target: at(100, 50, 'left') }, [
      { x: 40, y: 80 },
    ]);

    // Down to the bend's level, along it past the bend and up into the handle: no dead-end branch
    expect(points).toEqual([
      { x: 0, y: 0 },
      { x: 24, y: 0 },
      { x: 24, y: 80 },
      { x: 76, y: 80 },
      { x: 76, y: 50 },
      { x: 100, y: 50 },
    ]);
    expectRightAngles(points);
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
    expectRightAngles(points);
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
    expectRightAngles(points);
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
    expectRightAngles(points);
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
    // Legs of 50, 100 and 50: the middle, 100 along, is the middle of the long leg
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
    // Everything from the first bend on is the same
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
    // The middle leg is 8 long: r becomes 4 on both of its corners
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

    // First leg is 6 long: r is 3 at the first corner
    expect(path.startsWith('M 0 0 L 3 0 Q 6 0 6 3')).toBe(true);
  });

  it('draws a bend inside the target node without NaN: through it, and into the handle from outside', () => {
    const source = at(0, 0, 'right');
    const target = at(100, 0, 'left');
    const bend = { x: 150, y: 0 };
    const { path, points } = orthogonalPath({ source, target }, [bend], radius);

    // No line avoids the node and passes the bend, so the node is not kept clear; the rest of the rules hold
    expect(violations(points, { source, target, rects: [] }, [bend])).toEqual([]);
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
    // A smoothstep with a step in the middle: the corner at (110,20) is L before, Q through the corner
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

    expect(polylineLength(points)).toBe(manhattanLength(points));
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
const SIDE_PAIRS = SIDES.flatMap((sourceSide) =>
  SIDES.map((targetSide) => ({ sourceSide, targetSide })),
);
const ORIGIN: Point = { x: 0, y: 0 };

interface Placement {
  sourceSide: Side;
  targetSide: Side;
  targetCorner: Point;
}

interface Nodes {
  source: PathAnchor;
  target: PathAnchor;
  rects: readonly ReturnType<typeof nodeRect>[];
}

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

type Leg = readonly [Point, Point];

function legsOf(points: readonly Point[]): Leg[] {
  return points.slice(1).map((point, i) => [points[i]!, point] as const);
}

function isBetween(value: number, low: number, high: number): boolean {
  return value > low && value < high;
}

function isInRange(value: number, end: number, otherEnd: number): boolean {
  return value >= Math.min(end, otherEnd) && value <= Math.max(end, otherEnd);
}

function isWithin(rect: ReturnType<typeof nodeRect>, point: Point, margin: number): boolean {
  return (
    isBetween(point.x, rect.left - margin, rect.right + margin) &&
    isBetween(point.y, rect.top - margin, rect.bottom + margin)
  );
}

/** How long the stretch is that two legs running along the `along` axis have in common. */
function sharedLength([first, second]: Leg, [third, fourth]: Leg, along: 'x' | 'y'): number {
  return (
    Math.min(Math.max(first[along], second[along]), Math.max(third[along], fourth[along])) -
    Math.max(Math.min(first[along], second[along]), Math.min(third[along], fourth[along]))
  );
}

function isDrawnTwice(leg: Leg, other: Leg): boolean {
  const [[first, second], [third, fourth]] = [leg, other];

  if (first.y === second.y && third.y === fourth.y && first.y === third.y) {
    return sharedLength(leg, other, 'x') > 0;
  }

  const isSameColumn = first.x === second.x && third.x === fourth.x && first.x === third.x;

  return isSameColumn && sharedLength(leg, other, 'y') > 0;
}

function endViolations(legs: readonly Leg[], { source, target }: Nodes): string[] {
  const broken: string[] = [];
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

  return broken;
}

function overlapViolations(legs: readonly Leg[]): string[] {
  const broken: string[] = [];

  for (let i = 1; i < legs.length; i++) {
    const before = legDirection(...legs[i - 1]!);
    const now = legDirection(...legs[i]!);

    if (before.x === -now.x && before.y === -now.y) {
      broken.push('P3: turns back');
    }
  }

  for (let i = 0; i < legs.length; i++) {
    const twice = legs.slice(i + 1).filter((other) => isDrawnTwice(legs[i]!, other));

    broken.push(...twice.map(() => 'P3: a stretch is drawn twice'));
  }

  return broken;
}

function bendViolations(legs: readonly Leg[], bends: readonly Point[]): string[] {
  const missed = bends.filter(
    (bend) =>
      !legs.some(
        ([start, end]) => isInRange(bend.x, start.x, end.x) && isInRange(bend.y, start.y, end.y),
      ),
  );

  return missed.map((bend) => `P4: bend ${bend.x},${bend.y} is not on the line`);
}

function isThrough([start, end]: Leg, rect: ReturnType<typeof nodeRect>): boolean {
  const isAcross = Math.max(start.x, end.x) > rect.left && Math.min(start.x, end.x) < rect.right;
  const isDown = Math.max(start.y, end.y) > rect.top && Math.min(start.y, end.y) < rect.bottom;

  return isAcross && isDown;
}

function nodeViolations(legs: readonly Leg[], rects: Nodes['rects']): string[] {
  const through = rects.flatMap((rect) => legs.filter((leg) => isThrough(leg, rect)));

  return through.map(() => 'P2: goes through a node');
}

/** Everything the rules of the line say about `points`; the list of what is broken, empty when nothing is. */
function violations(points: readonly Point[], nodes: Nodes, bends: readonly Point[]): string[] {
  const legs = legsOf(points);
  const isRightAngled = legs.every(([start, end]) => (start.x === end.x) !== (start.y === end.y));

  const shape = isRightAngled ? [] : ['not right-angled'];

  return [
    ...shape,
    ...endViolations(legs, nodes),
    ...overlapViolations(legs),
    ...bendViolations(legs, bends),
    ...nodeViolations(legs, nodes.rects),
  ];
}

/** The two nodes of a line, the source one at the origin of the sheet. */
function nodesAt({ sourceSide, targetSide, targetCorner }: Placement): Nodes {
  return {
    source: handleAnchor(ORIGIN, sourceSide as never),
    target: handleAnchor(targetCorner, targetSide as never),
    rects: [nodeRect(ORIGIN), nodeRect(targetCorner)],
  };
}

function lineViolations(nodes: Nodes, bends: readonly Point[]): string[] {
  const { points } = orthogonalPath({ source: nodes.source, target: nodes.target }, bends);

  return violations(points, nodes, bends);
}

describe('orthogonalPath rules, whatever the bend and the nodes are', () => {
  // The other node: beside, diagonal, above and below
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
  const isAtNode = (rects: Nodes['rects'], point: Point) =>
    rects.some((rect) => isWithin(rect, point, half));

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

    // Exactly on the axis of a handle, and 200 away from it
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
    const rects = [nodeRect(client), nodeRect(service)];

    const { points } = orthogonalPath({ source, target }, [bend]);

    expect(violations(points, { source, target, rects }, [bend])).toEqual([]);
    // The last leg comes from the left, from outside the node, into the left handle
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
    const rects = [nodeRect(upper), nodeRect(lower)];

    const { points } = orthogonalPath({ source, target }, [bend]);

    expect(violations(points, { source, target, rects }, [bend])).toEqual([]);
    expect(points[0]).toEqual({ x: source.x, y: source.y });
    expect(points[points.length - 1]).toEqual({ x: target.x, y: target.y });
    // 200 out and 200 back, and the way between the handles once: nothing shorter reaches the bend
    expect(polylineLength(points)).toBe(target.y - source.y + 400);
  });

  function spotsBetween({ source, target, rects }: Nodes): Point[] {
    const mid = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };

    return [
      { x: mid.x, y: mid.y },
      { x: mid.x + 200, y: mid.y - 60 },
      { x: mid.x - 200, y: mid.y + 60 },
      { x: source.x, y: mid.y + 150 },
      { x: target.x + 120, y: target.y },
      { x: source.x + 24, y: source.y },
      { x: target.x, y: target.y - 24 },
    ].filter((point) => !isAtNode(rects, point));
  }

  function twoBendCases(targetCorner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });
      const spots = spotsBetween(nodes);
      const where = `target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide}`;

      return spots.flatMap((spot) =>
        spots
          .filter((otherSpot) => otherSpot !== spot)
          .map((otherSpot) => ({ nodes, where, bends: [spot, otherSpot] })),
      );
    });
  }

  it('keeps P1 to P4 with two bends, in either order, wherever they are outside the nodes', () => {
    const corners = [targetCorners[1]!, targetCorners[4]!, targetCorners[6]!];
    const cases = corners.flatMap(twoBendCases);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, where, bends: [spot, otherSpot] }) =>
      lineViolations(nodes, [spot!, otherSpot!]).map(
        (what) => `${what}: ${where} bends ${spot!.x},${spot!.y} ${otherSpot!.x},${otherSpot!.y}`,
      ),
    );

    expect(tried).toBeGreaterThan(1000);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });

  it('two nodes 12 apart side by side have their facing handles on one point: there is no line to draw', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'left' as never);
    const target = handleAnchor({ x: -NODE_WIDTH - 12, y: 0 }, 'right' as never);

    expect([target.x, target.y]).toEqual([source.x, source.y]);
  });

  // Bends on a 300 px lattice round both nodes, three at a time in a fixed spread of orders
  function freeLattice(rects: Nodes['rects']): Point[] {
    const lattice: Point[] = [];

    for (let x = -600; x <= 900; x += 300) {
      for (let y = -480; y <= 600; y += 360) {
        lattice.push({ x, y });
      }
    }

    return lattice.filter((point) => !isAtNode(rects, point));
  }

  function threeBendCases(targetCorner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });
      const free = freeLattice(nodes.rects);
      const sides = `${sourceSide}->${targetSide}`;

      return free.map((bend, i) => ({
        nodes,
        sides,
        bends: [bend, free[(i * 7 + 3) % free.length]!, free[(i * 5 + 11) % free.length]!],
      }));
    });
  }

  it('keeps P1 to P4 with three bends', () => {
    const cases = threeBendCases(targetCorners[1]!);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, sides, bends }) =>
      lineViolations(nodes, bends).map(
        (what) => `${what}: ${sides} bends ${JSON.stringify(bends)}`,
      ),
    );

    expect(tried).toBeGreaterThan(300);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });

  function gapViolations(gap: number): string[] {
    const targetCorner = { x: -NODE_WIDTH - gap, y: 0 };
    const nodes = nodesAt({ sourceSide: 'left', targetSide: 'right', targetCorner });
    const bends = [
      { x: 72, y: -516 },
      { x: -96, y: -120 },
      { x: -300, y: 240 },
    ];

    return bends.flatMap((bend) =>
      lineViolations(nodes, [bend]).map((what) => `${what}: gap ${gap} bend ${bend.x},${bend.y}`),
    );
  }

  it('finds the way between two nodes 24 to 48 apart side by side, a bend above them (the middle line of the gap)', () => {
    const broken = [24, 32, 36, 48].flatMap(gapViolations);

    expect(broken).toEqual([]);
  });

  function oneBendCases(targetCorner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });
      const where = `target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide}`;
      const bends = bendsAround(nodes.source, nodes.target);

      return bends
        .filter((bend) => !isAtNode(nodes.rects, bend))
        .map((bend) => ({ nodes, where, bend }));
    });
  }

  it('keeps P1 to P4 for every pair of sides, position of the nodes and bend', () => {
    const cases = targetCorners.flatMap(oneBendCases);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, where, bend }) =>
      lineViolations(nodes, [bend]).map((what) => `${what}: ${where} bend ${bend.x},${bend.y}`),
    );

    expect(tried).toBeGreaterThan(3000);
    expect(broken.slice(0, 40), `${broken.length} broken of ${tried}`).toEqual([]);
  });
});

describe('orthogonalPath when the search runs out of its steps (SSD-381)', () => {
  // Each input used up the 20000 steps of the search that keeps the nodes in the way
  // and was then drawn through the target node
  it.each([
    [
      'left -> right, target 192,288',
      {
        sourceSide: 'left',
        targetSide: 'right',
        targetCorner: { x: 192, y: 288 },
        bends: [
          { x: 336, y: -216 },
          { x: 324, y: 528 },
          { x: 300, y: -684 },
        ],
      },
    ],
    [
      'right -> top, target 588,84',
      {
        sourceSide: 'right',
        targetSide: 'top',
        targetCorner: { x: 588, y: 84 },
        bends: [
          { x: 696, y: 468 },
          { x: 696, y: -372 },
          { x: 660, y: 204 },
        ],
      },
    ],
  ] as const)(
    '%s: the line keeps P1 to P4, in particular it does not go through a node',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found).toEqual([]);
    },
  );

  // The searches that keep the nodes in the way give up (the step limit, or the 16 searches with lanes)
  // before they have a line that does not run over itself: the first way found is drawn, so P3 may not hold
  it.each([
    [
      'left -> top, target -180,-96',
      {
        sourceSide: 'left',
        targetSide: 'top',
        targetCorner: { x: -180, y: -96 },
        bends: [
          { x: 732, y: 12 },
          { x: 12, y: -12 },
        ],
      },
    ],
    [
      'bottom -> right, target -204,0',
      {
        sourceSide: 'bottom',
        targetSide: 'right',
        targetCorner: { x: -204, y: 0 },
        bends: [
          { x: -96, y: -180 },
          { x: 132, y: 432 },
          { x: 108, y: -60 },
        ],
      },
    ],
  ] as const)(
    '%s: the line that is drawn when the search gives up keeps P1, P2 and P4',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found.filter((what) => !what.startsWith('P3'))).toEqual([]);
    },
  );
});

describe('orthogonalPath with the nodes closer than a handle ring (SSD-386)', () => {
  // Nodes snap to 12 and are 184 wide, so two side by side are 8 apart: the 6 px rings of their handles
  // overlap and no line keeps both clear. The line goes round both nodes, never through one.
  it.each([
    [
      'right -> left, target 192,0',
      { sourceSide: 'right', targetSide: 'left', targetCorner: { x: 192, y: 0 }, bends: [] },
    ],
    [
      'bottom -> top, target 0,72',
      { sourceSide: 'bottom', targetSide: 'top', targetCorner: { x: 0, y: 72 }, bends: [] },
    ],
    [
      'right -> right, target -192,24, a bend',
      {
        sourceSide: 'right',
        targetSide: 'right',
        targetCorner: { x: -192, y: 24 },
        bends: [{ x: 96, y: -96 }],
      },
    ],
    [
      'top -> bottom, target 24,-72, two bends',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: 24, y: -72 },
        bends: [
          { x: -120, y: -24 },
          { x: 300, y: -36 },
        ],
      },
    ],
    [
      'left -> left, target 192,0, a bend in a ring',
      {
        sourceSide: 'left',
        targetSide: 'left',
        targetCorner: { x: 192, y: 0 },
        bends: [{ x: 190, y: -3 }],
      },
    ],
  ] as const)(
    '%s: the line keeps P1 to P4, in particular it does not go through a node',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });

      const found = lineViolations(nodes, bends);

      expect(found).toEqual([]);
    },
  );

  it('goes out past the end of the gap between two nodes 8 apart and back into it, not through them', () => {
    const source = handleAnchor(ORIGIN, 'bottom' as never);
    const target = handleAnchor({ x: 0, y: 72 }, 'top' as never);

    const { points } = orthogonalPath({ source, target }, []);

    expect(points.map((point) => `${point.x},${point.y}`).join(' ')).toBe(
      '92,70 92,71 208,71 208,65 92,65 92,66',
    );
  });

  /** The places the other node snaps to where the handle rings of the two overlap, not the nodes. */
  function snappedCorners(): Point[] {
    const corners: Point[] = [];

    for (let x = -192; x <= 192; x += 12) {
      for (let y = -72; y <= 72; y += 12) {
        if (Math.abs(x) >= NODE_WIDTH || Math.abs(y) >= NODE_HEIGHT) {
          corners.push({ x, y });
        }
      }
    }

    return corners;
  }

  function ringCases(targetCorner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner });
      const { source, target, rects } = nodes;
      const mid = { x: (source.x + target.x) / 2, y: (source.y + target.y) / 2 };
      const where = `target ${targetCorner.x},${targetCorner.y} ${sourceSide}->${targetSide}`;
      const bendLists = [
        [],
        [{ x: mid.x + 120, y: mid.y - 96 }],
        [{ x: source.x - 96, y: source.y + 96 }],
        [{ x: target.x + 24, y: target.y - 120 }],
      ];

      return bendLists
        .filter((bends) => !bends.some((bend) => rects.some((rect) => isWithin(rect, bend, 0))))
        .map((bends) => ({ nodes, where, bends }));
    });
  }

  it('keeps P1 to P4 for every side pair and every place of the other node that snaps, 0 or 1 bend', () => {
    const cases = snappedCorners().flatMap(ringCases);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, where, bends }) =>
      lineViolations(nodes, bends).map(
        (what) => `${what}: ${where} bends ${JSON.stringify(bends)}`,
      ),
    );

    expect(tried).toBeGreaterThan(5000);
    expect(broken.slice(0, 20), `${broken.length} broken of ${tried}`).toEqual([]);
  });
});

describe('orthogonalPath when the steps of one line run out round the bodies (SSD-396)', () => {
  const route = (placement: Placement, bends: readonly Point[]) => {
    const nodes = nodesAt(placement);
    const { points } = orthogonalPath({ source: nodes.source, target: nodes.target }, bends);
    const found = violations(points, nodes, bends);

    return { found, line: points.map((point) => `${point.x},${point.y}`).join(' ') };
  };

  // The other searches use up all of MOST_LINE_STEPS (60000), none is left to go round the bodies.
  // Without the limit the search finds a line outside the nodes, so this line is how the limit shows.
  it('with no step left for the search round the bodies the line stays the open one, through the nodes', () => {
    const placement: Placement = {
      sourceSide: 'right',
      targetSide: 'bottom',
      targetCorner: { x: 48, y: -72 },
    };

    const { found, line } = route(placement, [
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

  // The search round the bodies is cut off at what is left of the 60000 steps and draws the first way found,
  // which runs over itself (P3). A larger limit finds a way that does not, so raising it changes the line.
  it.each([
    [
      'top -> bottom, target -192,156',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: -192, y: 156 },
        bends: [
          { x: -24, y: 156 },
          { x: -396, y: -108 },
          { x: -36, y: 156 },
          { x: -12, y: -72 },
        ],
        expected:
          '92,-6 92,-24 -24,-24 -24,156 -216,156 -216,-108 -396,-108 -396,156 -24,156 -24,-72 -4,-72 -4,244 -100,244 -100,226',
      },
    ],
    [
      'bottom -> top, target 228,36',
      {
        sourceSide: 'bottom',
        targetSide: 'top',
        targetCorner: { x: 228, y: 36 },
        bends: [
          { x: -468, y: 312 },
          { x: -396, y: -300 },
          { x: -216, y: 312 },
          { x: -132, y: -72 },
          { x: 228, y: 84 },
          { x: -288, y: 312 },
        ],
        expected:
          '92,70 92,312 -468,312 -468,-300 -216,-300 -216,312 -132,312 -132,-72 228,-72 228,124 -288,124 -288,312 208,312 208,12 320,12 320,30',
      },
    ],
  ] as const)(
    '%s: the way found before the steps ran out is drawn, as it is',
    (_name, { sourceSide, targetSide, targetCorner, bends, expected }) => {
      const { found, line } = route({ sourceSide, targetSide, targetCorner }, bends);

      expect(found.every((what) => what.startsWith('P3'))).toBe(true);
      expect(found.length).toBeGreaterThan(0);
      expect(line).toBe(expected);
    },
  );

  // No search finds a line that does not run over itself inside the steps: the first way of the last one
  // (`round.plain`) is drawn, not the open line through a node, because P2 is worth more than P3.
  it.each([
    [
      'top -> bottom, target -192,156',
      {
        sourceSide: 'top',
        targetSide: 'bottom',
        targetCorner: { x: -192, y: 156 },
        bends: [
          { x: -24, y: 156 },
          { x: -396, y: -108 },
          { x: -36, y: 156 },
          { x: -12, y: -72 },
        ],
      },
    ],
    [
      'top -> left, target -180,-72',
      {
        sourceSide: 'top',
        targetSide: 'left',
        targetCorner: { x: -180, y: -72 },
        bends: [
          { x: -108, y: 144 },
          { x: -300, y: 48 },
          { x: 84, y: 0 },
          { x: 216, y: -120 },
          { x: -84, y: -348 },
          { x: 84, y: 0 },
        ],
      },
    ],
    [
      'bottom -> top, target 60,72',
      {
        sourceSide: 'bottom',
        targetSide: 'top',
        targetCorner: { x: 60, y: 72 },
        bends: [
          { x: 252, y: 132 },
          { x: -288, y: 216 },
          { x: -348, y: -48 },
          { x: 420, y: -276 },
          { x: 132, y: 204 },
          { x: 252, y: 120 },
          { x: 444, y: -324 },
        ],
      },
    ],
  ] as const)(
    '%s: with no line from the lanes the line keeps out of the nodes, P3 is what it gives up',
    (_name, { sourceSide, targetSide, targetCorner, bends }) => {
      const { found } = route({ sourceSide, targetSide, targetCorner }, bends);

      expect(found.filter((what) => !what.startsWith('P3'))).toEqual([]);
    },
  );
});

/** The line of the turn rule alone, as it was before the search: `git show 136b6f9:src/canvas/edge-path.ts`. */
function plainLine(source: PathAnchor, target: PathAnchor, bends: readonly Point[]): Point[] {
  const across = (side: Side) => side === 'left' || side === 'right';
  const stops = [source, ...bends, target];
  const raw: Point[] = [{ x: source.x, y: source.y }];
  let isHorizontal = across(source.side);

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

        return !isHorizontal;
      };

      const isHorizontalFirst = firstTurn();

      raw.push(isHorizontalFirst ? { x: end.x, y: previous.y } : { x: previous.x, y: end.y });
      isHorizontal = !isHorizontalFirst;
    } else if (previous.x !== end.x) {
      isHorizontal = true;
    } else if (previous.y !== end.y) {
      isHorizontal = false;
    }

    raw.push({ x: end.x, y: end.y });
  }

  const distinct = raw.filter(
    (point, i) => i === 0 || point.x !== raw[i - 1]!.x || point.y !== raw[i - 1]!.y,
  );
  const out: Point[] = [];

  distinct.forEach((point, i) => {
    if (!isStraightThrough(out[out.length - 1], point, distinct[i + 1])) {
      out.push(point);
    }
  });

  return out;
}

/** Whether the line passes `point` on one axis without turning back. */
function isStraightThrough(
  previous: Point | undefined,
  point: Point,
  next: Point | undefined,
): boolean {
  if (previous === undefined || next === undefined) {
    return false;
  }

  const isOnwards = (across: 'x' | 'y', along: 'x' | 'y') =>
    previous[across] === point[across] &&
    point[across] === next[across] &&
    (point[along] - previous[along]) * (next[along] - point[along]) > 0;

  return isOnwards('x', 'y') || isOnwards('y', 'x');
}

describe('orthogonalPath keeps every line that already kept the rules (criterion 9)', () => {
  const node = (x: number, y: number, side: Side) => handleAnchor({ x, y }, side as never);

  // The scenarios of tests/e2e/editor/edges/waypoints-snapshot.spec.ts and
  // tests/e2e/export/edge-waypoints-export.spec.ts: the lines they held before lines were searched for
  it.each([
    [
      'snapshot',
      {
        source: node(96, 120, 'right'),
        target: node(576, 360, 'left'),
        bends: [
          { x: 336, y: 96 },
          { x: 408, y: 288 },
          { x: 480, y: 288 },
        ],
        line: '286,152 336,152 336,96 408,96 408,288 480,288 480,392 570,392',
      },
    ],
    [
      'export W1',
      {
        source: node(0, 0, 'right'),
        target: node(480, 0, 'left'),
        bends: [
          { x: 240, y: -600 },
          { x: 424, y: -600 },
        ],
        line: '190,32 240,32 240,-600 424,-600 424,32 474,32',
      },
    ],
    [
      'export W2',
      {
        source: node(0, 0, 'right'),
        target: node(480, 0, 'left'),
        bends: [
          { x: 240, y: 700 },
          { x: 424, y: 700 },
        ],
        line: '190,32 240,32 240,700 424,700 424,32 474,32',
      },
    ],
    [
      'export W3',
      {
        source: node(0, 0, 'bottom'),
        target: node(0, 400, 'top'),
        bends: [
          { x: -600, y: 160 },
          { x: -600, y: 304 },
        ],
        line: '92,70 92,160 -600,160 -600,304 92,304 92,394',
      },
    ],
    [
      'export W4',
      {
        source: node(0, 0, 'bottom'),
        target: node(0, 400, 'top'),
        bends: [
          { x: 800, y: 160 },
          { x: 800, y: 304 },
        ],
        line: '92,70 92,160 800,160 800,304 92,304 92,394',
      },
    ],
  ])('%s', (_name, { source, target, bends, line }) => {
    const { points } = orthogonalPath({ source, target }, bends);

    expect(points.map((point) => `${point.x},${point.y}`).join(' ')).toBe(line);
    expect(points).toEqual(plainLine(source, target, bends));
  });

  function oneBendGrid(): Point[] {
    const bends: Point[] = [];

    for (let x = -720; x <= 1200; x += 120) {
      for (let y = -480; y <= 840; y += 120) {
        bends.push({ x, y });
      }
    }

    return bends;
  }

  function sweepCases(corner: Point) {
    return SIDE_PAIRS.flatMap(({ sourceSide, targetSide }) => {
      const nodes = nodesAt({ sourceSide, targetSide, targetCorner: corner });
      const where = `${sourceSide}->${targetSide} ${corner.x},${corner.y}`;

      return oneBendGrid().map((bend) => ({
        nodes,
        where: `${where} bend ${bend.x},${bend.y}`,
        bends: [bend],
        old: plainLine(nodes.source, nodes.target, [bend]),
      }));
    });
  }

  it('draws the old line, point for point, wherever it keeps P1 to P4, and another only where it does not', () => {
    const corners = [
      { x: 480, y: 0 },
      { x: 480, y: 300 },
      { x: 0, y: 300 },
      { x: -480, y: -300 },
    ];
    const cases = corners.flatMap(sweepCases);
    const keeping = cases.filter(
      ({ nodes, bends, old }) => violations(old, nodes, bends).length === 0,
    );
    const kept = keeping.length;
    const redrawn = cases.length - kept;

    const changed = keeping
      .filter(({ nodes: { source, target }, bends, old }) => {
        const { points } = orthogonalPath({ source, target }, bends);

        return JSON.stringify(points) !== JSON.stringify(old);
      })
      .map(({ where }) => where);

    // Both kinds are in the set: the check is not empty either way
    expect(kept).toBeGreaterThan(1000);
    expect(redrawn).toBeGreaterThan(1000);
    expect(changed.slice(0, 20), `${changed.length} of ${kept}`).toEqual([]);
  });
});

/** The axis two legs are spread on when they run parallel to one another; null when they do not. */
function spreadAxis([first, second]: Leg, [third, fourth]: Leg): 'x' | 'y' | null {
  if (first.y === second.y && third.y === fourth.y) {
    return 'y';
  }

  return first.x === second.x && third.x === fourth.x ? 'x' : null;
}

/**
 * The legs that run in opposite directions, closer than a grid step, with a stretch of the way in common.
 * Legs on one line (gap 0) are P3, not this.
 */
function hairpins(points: readonly Point[]): string[] {
  const legs = legsOf(points);

  return legs.flatMap((leg, i) =>
    legs
      .slice(i + 1)
      .map((other) => hairpinOf(leg, other))
      .filter((found) => found !== null),
  );
}

function hairpinOf(leg: Leg, other: Leg): string | null {
  const across = spreadAxis(leg, other);

  if (across === null) {
    return null;
  }

  const along = across === 'y' ? 'x' : 'y';
  const [first, second] = leg;
  const [third, fourth] = other;
  const gap = Math.abs(first[across] - third[across]);

  if (gap === 0 || gap >= SNAP_STEP || sharedLength(leg, other, along) <= 0) {
    return null;
  }

  const isOpposite =
    Math.sign(second[along] - first[along]) === -Math.sign(fourth[along] - third[along]);

  return isOpposite ? `${across} ${first[across]}/${third[across]}` : null;
}

function isCross(leg: Leg, other: Leg): boolean {
  const [[horizontalStart, horizontalEnd], [verticalStart, verticalEnd]] =
    leg[0].y === leg[1].y ? [leg, other] : [other, leg];

  if (horizontalStart.y !== horizontalEnd.y || verticalStart.x !== verticalEnd.x) {
    return false;
  }

  return (
    isBetween(
      verticalStart.x,
      Math.min(horizontalStart.x, horizontalEnd.x),
      Math.max(horizontalStart.x, horizontalEnd.x),
    ) &&
    isBetween(
      horizontalStart.y,
      Math.min(verticalStart.y, verticalEnd.y),
      Math.max(verticalStart.y, verticalEnd.y),
    )
  );
}

/** How many pairs of legs that do not follow one another cross at a point inside both of them. */
function crossings(points: readonly Point[]): number {
  const legs = legsOf(points);
  let count = 0;

  for (let i = 0; i < legs.length; i++) {
    count += legs.slice(i + 2).filter((other) => isCross(legs[i]!, other)).length;
  }

  return count;
}

describe('orthogonalPath does not go out and back along two legs closer than a grid step (SSD-380)', () => {
  const lineOf = (points: readonly Point[]) =>
    points.map((point) => `${point.x},${point.y}`).join(' ');

  // The way round the target used to go up along 238 and come down along 240
  it('a bend 2 px from the line round the target: the way up keeps a grid step from the way down', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: 24, y: 384 }, 'bottom' as never);
    const bends = [{ x: 240, y: -540 }];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(hairpins(points)).toEqual([]);
    const rects = [nodeRect({ x: 0, y: 0 }), nodeRect({ x: 24, y: 384 })];

    expect(violations(points, { source, target, rects }, bends)).toEqual([]);
    // The way up moved 10 px away from the way down, the bend is on the line as before
    expect(lineOf(points)).toBe('190,32 228,32 228,-540 240,-540 240,478 116,478 116,454');
  });

  // On the sample sheet the way back past the nodes ran along 212 beside the way out along 214,
  // for the 60 px of the gap between the nodes
  it('a bend far above the gap between two nodes: the way back past the nodes is a grid step from the way out', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: 240, y: 0 }, 'left' as never);
    const bends = [{ x: 900, y: -300 }];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(hairpins(points)).toEqual([]);
    const rects = [nodeRect({ x: 0, y: 0 }), nodeRect({ x: 240, y: 0 })];

    expect(violations(points, { source, target, rects }, bends)).toEqual([]);
    expect(lineOf(points)).toBe(
      '190,32 214,32 214,-30 900,-30 900,-300 202,-300 202,56 214,56 214,32 234,32',
    );
  });

  /** Whether a bend is a grid step or nearer to a line through a handle: there the bend wins over the step. */
  function isNearHandleLine({ source, target }: Nodes, { x, y }: Point): boolean {
    const isNearEnd = [source.x, target.x].some((endX) => Math.abs(x - endX) <= SNAP_STEP);
    const isNearRow = [source.y, target.y].some((endY) => Math.abs(y - endY) <= SNAP_STEP);

    return isNearEnd || isNearRow;
  }

  /** Every bend of a 36 px grid that is clear of the handle lines and 24 px away from both nodes. */
  function clearBendCases(placement: Placement) {
    const nodes = nodesAt(placement);
    const { sourceSide, targetSide, targetCorner } = placement;
    const where = `${sourceSide}->${targetSide} ${targetCorner.x},${targetCorner.y}`;
    const cases: { nodes: Nodes; where: string; bend: Point }[] = [];

    for (let x = -900; x <= 1200; x += 36) {
      for (let y = -900; y <= 1200; y += 36) {
        const isTooNear =
          isNearHandleLine(nodes, { x, y }) ||
          nodes.rects.some((rect) => isWithin(rect, { x, y }, 24));

        if (!isTooNear) {
          cases.push({ nodes, where, bend: { x, y } });
        }
      }
    }

    return cases;
  }

  // About 19.8k calls of orthogonalPath: 1 s alone, up to 3.8 s on a loaded machine against the default 5 s.
  // The timeout is 3x that; the sample is not thinned.
  const SWEEP_TIMEOUT_MS = 12_000;

  it(
    'no hairpin for a bend more than a grid step from the lines through the handles, round nodes with room',
    () => {
      const placements: Placement[] = [
        { sourceSide: 'right', targetSide: 'left', targetCorner: { x: 240, y: 0 } },
        { sourceSide: 'right', targetSide: 'bottom', targetCorner: { x: 24, y: 384 } },
        { sourceSide: 'right', targetSide: 'left', targetCorner: { x: 480, y: 300 } },
        { sourceSide: 'bottom', targetSide: 'top', targetCorner: { x: 0, y: 300 } },
        { sourceSide: 'bottom', targetSide: 'top', targetCorner: { x: 480, y: 300 } },
        { sourceSide: 'top', targetSide: 'bottom', targetCorner: { x: -480, y: -300 } },
      ];
      const cases = placements.flatMap(clearBendCases);
      const tried = cases.length;

      const found = cases.flatMap(({ nodes: { source, target }, where, bend }) => {
        const { points } = orthogonalPath({ source, target }, [bend]);

        return hairpins(points).length > 0
          ? [`${where} bend ${bend.x},${bend.y}: ${lineOf(points)}`]
          : [];
      });

      expect(tried).toBeGreaterThan(10000);
      expect(found.slice(0, 5), `${found.length} of ${tried}`).toEqual([]);
    },
    SWEEP_TIMEOUT_MS,
  );

  it('the oracle sees the witnesses of the old line (it is not blind)', () => {
    expect(hairpins(pointsOf('190,32 238,32 238,-540 240,-540 240,478 116,478 116,454'))).toEqual([
      'x 238/240',
    ]);
    expect(
      hairpins(
        pointsOf('190,32 214,32 214,-30 900,-30 900,-300 212,-300 212,56 214,56 214,32 234,32'),
      ),
    ).toEqual(['x 214/212', 'x 212/214']);
    // A grid step apart is not a hairpin; legs one on the other are P3, not this
    expect(hairpins(pointsOf('0,0 0,100 12,100 12,0'))).toEqual([]);
    expect(hairpins(pointsOf('0,0 0,100 0,50'))).toEqual([]);
  });

  // The line the search gives here crosses itself twice; the leg moved off the hairpin made it four
  it('the leg is not moved off a hairpin when that makes the line cross itself more often', () => {
    const source = handleAnchor({ x: 0, y: 0 }, 'right' as never);
    const target = handleAnchor({ x: -481, y: -55 }, 'left' as never);
    const bends = [
      { x: -152.5, y: -15.5 },
      { x: 193, y: 11 },
    ];
    const { points } = orthogonalPath({ source, target }, bends);

    expect(crossings(points)).toBe(2);
    // The legs 193 and 190 stay a hairpin: the step would cost two more crossings
    expect(hairpins(points)).not.toEqual([]);
  });

  it('the oracle counts crossings of legs that do not follow one another', () => {
    // A plus: the first and the third leg cross; legs that follow one another and legs that only touch do not
    expect(crossings(pointsOf('0,0 20,0 20,20 10,20 10,-10'))).toBe(1);
    expect(crossings(pointsOf('0,0 20,0 20,20 0,20'))).toBe(0);
    expect(crossings(pointsOf('0,0 20,0 20,20 10,20 10,0'))).toBe(0);
  });

  // The bend 12,32 is inside the target, so the line goes out along y 70 and back along y 74. Moving the way
  // out up to 62 is shorter but runs through the target (y 0 to 64), so the way back moves down to 82.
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
   * A line down x 12 and back up x 4, past a target handle `reach` px right of x 0: the bend 12,-20 holds the
   * way down, so only the way back can move, to x 0. Drawn for a left handle and turned for the other sides.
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
      // The handle is 2 px farther: x 0 is now inside the last leg, so the way back stays on x 4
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

    const rects = [nodeRect({ x: 0, y: 0 }), nodeRect({ x: 24, y: 384 })];

    expect(violations(points, { source, target, rects }, bends)).toEqual([]);
  });
});

function pointsOf(line: string): Point[] {
  return line.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);

    return { x: x!, y: y! };
  });
}
