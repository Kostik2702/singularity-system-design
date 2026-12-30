import { describe, expect, it } from 'vitest';
import type { Point } from '@/common/types/canvas/point';
import { SNAP_STEP } from '@/canvas/metrics';
import { at } from '@/canvas/testing/fixtures-dom';
import { handleAnchor } from '@/canvas/geometry';
import { orthogonalPath } from './edge-path';
import {
  type Side,
  SIDES,
  type Placement,
  type Nodes,
  nodeRect,
  type Leg,
  legsOf,
  isBetween,
  isWithin,
  sharedLength,
  violations,
  nodesAt,
} from './testing/line-rules';

/** The axis two legs are spread on when they run parallel to one another; null when they do not. */
function spreadAxis([first, second]: Leg, [third, fourth]: Leg): 'x' | 'y' | null {
  if (first.y === second.y && third.y === fourth.y) {
    return 'y';
  }

  return first.x === second.x && third.x === fourth.x ? 'x' : null;
}

/**
 * The legs that run in opposite directions, closer than a grid step, with a stretch of the way in common.
 * Legs on one line (gap 0) are not a hairpin: the line runs over itself, and another rule counts that.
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

describe('orthogonalPath does not go out and back along two legs closer than a grid step', () => {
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
    // A grid step apart is not a hairpin, and neither are legs that lie one on the other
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
