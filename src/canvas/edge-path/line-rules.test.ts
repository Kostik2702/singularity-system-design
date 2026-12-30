import { describe, expect, it } from 'vitest';
import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { HANDLE_SIZE, NODE_WIDTH } from '@/canvas/metrics';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath, polylineLength } from './edge-path';
import {
  type Side,
  SIDE_PAIRS,
  type Nodes,
  nodeRect,
  isWithin,
  violations,
  nodesAt,
  lineViolations,
} from './testing/line-rules';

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

  it('a bend above and to the right of the target does not take the line through the node; the arrow points into it', () => {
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

  it('a bend 200 to the side of a straight vertical line makes the shortest detour, not a dead-end branch', () => {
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

  it('keeps every rule of the line with two bends, in either order, wherever they are outside the nodes', () => {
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

  it('keeps every rule of the line with three bends', () => {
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

  it('keeps every rule of the line for every pair of sides, position of the nodes and bend', () => {
    const cases = targetCorners.flatMap(oneBendCases);
    const tried = cases.length;

    const broken = cases.flatMap(({ nodes, where, bend }) =>
      lineViolations(nodes, [bend]).map((what) => `${what}: ${where} bend ${bend.x},${bend.y}`),
    );

    expect(tried).toBeGreaterThan(3000);
    expect(broken.slice(0, 40), `${broken.length} broken of ${tried}`).toEqual([]);
  });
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

describe('orthogonalPath keeps every line that already kept the rules', () => {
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
      'export, bends far above',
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
      'export, bends far below',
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
      'export, bends far to the left',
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
      'export, bends far to the right',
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

  it('draws the old line, point for point, wherever it keeps every rule, and another only where it does not', () => {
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
