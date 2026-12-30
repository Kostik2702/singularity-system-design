import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { NODE_HEIGHT, NODE_WIDTH } from '@/canvas/metrics';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath } from '@/canvas/edge-path/edge-path';

/** The kinds of a broken rule: what a violation starts with. */
export const BROKEN = {
  ends: 'wrong end',
  overlap: 'runs over itself',
  bend: 'missed bend',
  node: 'through a node',
} as const;

export type Side = PathAnchor['side'];
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];
const HEADING: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

export const SIDE_PAIRS = SIDES.flatMap((sourceSide) =>
  SIDES.map((targetSide) => ({ sourceSide, targetSide })),
);
export const ORIGIN: Point = { x: 0, y: 0 };

export interface Placement {
  sourceSide: Side;
  targetSide: Side;
  targetCorner: Point;
}

export interface Nodes {
  source: PathAnchor;
  target: PathAnchor;
  rects: readonly ReturnType<typeof nodeRect>[];
}

/** The node a handle belongs to, a plain rectangle: the line must not go through its inside. */
export function nodeRect(corner: Point) {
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

export type Leg = readonly [Point, Point];

export function legsOf(points: readonly Point[]): Leg[] {
  return points.slice(1).map((point, i) => [points[i]!, point] as const);
}

export function isBetween(value: number, low: number, high: number): boolean {
  return value > low && value < high;
}

function isInRange(value: number, end: number, otherEnd: number): boolean {
  return value >= Math.min(end, otherEnd) && value <= Math.max(end, otherEnd);
}

export function isWithin(rect: ReturnType<typeof nodeRect>, point: Point, margin: number): boolean {
  return (
    isBetween(point.x, rect.left - margin, rect.right + margin) &&
    isBetween(point.y, rect.top - margin, rect.bottom + margin)
  );
}

/** How long the stretch is that two legs running along the `along` axis have in common. */
export function sharedLength([first, second]: Leg, [third, fourth]: Leg, along: 'x' | 'y'): number {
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
    broken.push(`${BROKEN.ends}: does not leave the source outwards`);
  }

  const into = { x: -HEADING[target.side].x, y: -HEADING[target.side].y };
  const last = legs[legs.length - 1];

  if (last === undefined || JSON.stringify(legDirection(...last)) !== JSON.stringify(into)) {
    broken.push(`${BROKEN.ends}: does not enter the target from outside`);
  }

  return broken;
}

function overlapViolations(legs: readonly Leg[]): string[] {
  const broken: string[] = [];

  for (let i = 1; i < legs.length; i++) {
    const before = legDirection(...legs[i - 1]!);
    const now = legDirection(...legs[i]!);

    if (before.x === -now.x && before.y === -now.y) {
      broken.push(`${BROKEN.overlap}: turns back`);
    }
  }

  for (let i = 0; i < legs.length; i++) {
    const twice = legs.slice(i + 1).filter((other) => isDrawnTwice(legs[i]!, other));

    broken.push(...twice.map(() => `${BROKEN.overlap}: a stretch is drawn twice`));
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

  return missed.map((bend) => `${BROKEN.bend}: ${bend.x},${bend.y} is not on the line`);
}

function isThrough([start, end]: Leg, rect: ReturnType<typeof nodeRect>): boolean {
  const isAcross = Math.max(start.x, end.x) > rect.left && Math.min(start.x, end.x) < rect.right;
  const isDown = Math.max(start.y, end.y) > rect.top && Math.min(start.y, end.y) < rect.bottom;

  return isAcross && isDown;
}

function nodeViolations(legs: readonly Leg[], rects: Nodes['rects']): string[] {
  const through = rects.flatMap((rect) => legs.filter((leg) => isThrough(leg, rect)));

  return through.map(() => `${BROKEN.node}: a leg is inside it`);
}

/** Everything the rules of the line say about `points`; the list of what is broken, empty when nothing is. */
export function violations(
  points: readonly Point[],
  nodes: Nodes,
  bends: readonly Point[],
): string[] {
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
export function nodesAt({ sourceSide, targetSide, targetCorner }: Placement): Nodes {
  return {
    source: handleAnchor(ORIGIN, sourceSide as never),
    target: handleAnchor(targetCorner, targetSide as never),
    rects: [nodeRect(ORIGIN), nodeRect(targetCorner)],
  };
}

export function lineViolations(nodes: Nodes, bends: readonly Point[]): string[] {
  const { points } = orthogonalPath({ source: nodes.source, target: nodes.target }, bends);

  return violations(points, nodes, bends);
}
