import type { HairpinMoveCandidate } from '../common/types/canvas/edge-path';
import type { SheetRect } from '../common/types/canvas/geometry';
import type { Point } from '../common/types/canvas/point';
import { crosses } from './edge-path-boxes';
import { isOnLeg, polylineLength, runsOverItself } from './edge-path-legs';
import { SNAP_STEP } from './metrics';

/** The most legs `separated` moves for one line; each move takes one hairpin away at least. */
const MOST_MOVES = 8;

/**
 * The line without its hairpins (see `hairpins`): of the two legs of the first one, the leg that leaves
 * the fewest hairpins, then the shortest line, is moved sideways until it is a grid step from the other.
 * A line without a hairpin is returned as it is. A leg is moved only when the line then breaks nothing
 * that it did not break before (it does not run over itself, nor through the `boxes`, nor touch or cross
 * itself more, and passes every bend it passed), and when the line has then fewer hairpins; otherwise the line
 * stays as it was, a hairpin and all: P1 to P4 are worth more than the step.
 */
export function separated(
  points: Point[],
  bends: readonly Point[],
  boxes: readonly SheetRect[],
): Point[] {
  let line = points;

  for (let move = 0; move < MOST_MOVES; move++) {
    const pairs = hairpins(line);
    const first = pairs[0];

    if (first === undefined) {
      return line;
    }

    const best = bestMove(line, pairs.length, first, bends, boxes);

    if (best === null) {
      return line;
    }

    line = best.line;
  }

  return line;
}

/**
 * The better of the two moves that take the first hairpin of `line` (`legs`, one of its `count`) apart;
 * `null` when neither may be made.
 */
function bestMove(
  line: readonly Point[],
  count: number,
  legs: readonly [number, number],
  bends: readonly Point[],
  boxes: readonly SheetRect[],
): HairpinMoveCandidate | null {
  const worse = flaws(line, bends, boxes);
  let best: HairpinMoveCandidate | null = null;

  for (const [leg, other] of [
    [legs[0], legs[1]],
    [legs[1], legs[0]],
  ] as const) {
    const moved = movedApart(line, leg, other);

    if (moved === null || flaws(moved, bends, boxes).some((count, i) => count > worse[i]!)) {
      continue;
    }

    const left = hairpins(moved).length;

    if (left >= count) {
      continue;
    }

    const length = polylineLength(moved);

    if (isBetterMove(left, length, best)) {
      best = { line: moved, left, length };
    }
  }

  return best;
}

/** The line with leg `leg` moved sideways until it is a grid step from leg `other`, on the side it is on. */
function movedApart(line: readonly Point[], leg: number, other: number): Point[] | null {
  const start = line[leg]!;
  const vertical = start.x === line[leg + 1]!.x;
  const from = vertical ? start.x : start.y;
  const side = vertical ? line[other]!.x : line[other]!.y;

  return shifted(line, leg, side + Math.sign(from - side) * SNAP_STEP);
}

/** Fewer hairpins left is better; of equal counts the shorter line. */
function isBetterMove(left: number, length: number, best: HairpinMoveCandidate | null): boolean {
  if (best === null || left < best.left) {
    return true;
  }

  return left === best.left && length < best.length;
}

/** The axis across the legs `a`-`b` and `c`-`d` when both run level or both run upright; else `null`. */
function acrossAxis(a: Point, b: Point, c: Point, d: Point): 'x' | 'y' | null {
  if (a.y === b.y && c.y === d.y) {
    return 'y';
  }

  if (a.x === b.x && c.x === d.x) {
    return 'x';
  }

  return null;
}

/**
 * The pairs of legs (by the index of their first point) that run side by side in opposite directions,
 * closer than a grid step, with a stretch of the way in common: the line goes out along one and comes
 * back along the other, a few px away. The search cannot see them: it draws its lines on grid lines that
 * lie 2 px apart where a bend, a node's frame and the middle of a gap are close together. Legs on one
 * line (no gap) are not these: `runsOverItself` has them.
 */
export function hairpins(points: readonly Point[]): [number, number][] {
  const found: [number, number][] = [];

  for (let i = 0; i + 1 < points.length; i++) {
    for (let j = i + 1; j + 1 < points.length; j++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const c = points[j]!;
      const d = points[j + 1]!;
      const across = acrossAxis(a, b, c, d);

      if (across === null) {
        continue;
      }

      const along = across === 'y' ? 'x' : 'y';
      const gap = Math.abs(a[across] - c[across]);

      if (gap === 0 || gap >= SNAP_STEP) {
        continue;
      }

      const shared =
        Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) -
        Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along]));

      if (shared > 0 && Math.sign(b[along] - a[along]) === -Math.sign(d[along] - c[along])) {
        found.push([i, j]);
      }
    }
  }

  return found;
}

/** The line with leg `k` (the one from point `k` to point `k + 1`) moved sideways onto `to`; `null` when that cannot be done. */
function shifted(points: readonly Point[], k: number, to: number): Point[] | null {
  // the first and the last leg start and end on a handle, and the legs next to the moved one are
  // stretched or shortened: they stay, with their direction
  if (k < 1 || k + 3 > points.length) {
    return null;
  }

  const a = points[k]!;
  const b = points[k + 1]!;
  const vertical = a.x === b.x;
  const across = vertical ? 'x' : 'y';
  const out = points.slice();

  out[k] = { ...a, [across]: to };
  out[k + 1] = { ...b, [across]: to };
  const before = points[k - 1]![across];
  const after = points[k + 2]![across];

  if ((a[across] - before) * (to - before) <= 0 || (after - b[across]) * (after - to) <= 0) {
    return null;
  }

  return out;
}

/** Whether `point` lies on the line, at a corner or along a leg. */
function lies(points: readonly Point[], point: Point): boolean {
  return points.some((to, i) => i > 0 && isOnLeg(points[i - 1]!, to, point));
}

/** How many corners of the line lie on a leg that does not end in them: the line touches itself there. */
function touches(points: readonly Point[]): number {
  let count = 0;

  points.forEach((p, v) => {
    for (let l = 1; l < points.length; l++) {
      if (l === v || l - 1 === v) {
        continue;
      }

      if (isOnLeg(points[l - 1]!, points[l]!, p)) {
        count++;
      }
    }
  });

  return count;
}

/** How many pairs of legs that do not follow one another cross at a point inside both of them. */
function crossings(points: readonly Point[]): number {
  let count = 0;

  for (let i = 1; i < points.length; i++) {
    for (let j = i + 2; j < points.length; j++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const c = points[j - 1]!;
      const d = points[j]!;
      const [h0, h1, v0, v1] = a.y === b.y ? [a, b, c, d] : [c, d, a, b];

      if (isCrossing(h0, h1, v0, v1)) {
        count++;
      }
    }
  }

  return count;
}

/** Whether the level leg `levelFrom`-`levelTo` and the upright leg `uprightFrom`-`uprightTo` cross inside both of them. */
function isCrossing(
  levelFrom: Point,
  levelTo: Point,
  uprightFrom: Point,
  uprightTo: Point,
): boolean {
  const isLevelAndUpright = levelFrom.y === levelTo.y && uprightFrom.x === uprightTo.x;

  return (
    isLevelAndUpright &&
    isStrictlyInRange(uprightFrom.x, levelFrom.x, levelTo.x) &&
    isStrictlyInRange(levelFrom.y, uprightFrom.y, uprightTo.y)
  );
}

/** Whether `value` lies between `one` and `other`, neither included, whichever of them is the lower. */
function isStrictlyInRange(value: number, one: number, other: number): boolean {
  return value > Math.min(one, other) && value < Math.max(one, other);
}

/**
 * What a line has that is wrong with it besides hairpins: whether it runs over itself, how many of its
 * legs go through a box, how many of the bends it does not pass, how often it touches itself and how
 * many times it crosses itself. `separated` compares the counts one by one, so the order does not matter.
 */
function flaws(
  points: readonly Point[],
  bends: readonly Point[],
  boxes: readonly SheetRect[],
): number[] {
  return [
    runsOverItself(points) ? 1 : 0,
    points.filter((b, i) => i > 0 && boxes.some((box) => crosses(box, points[i - 1]!, b))).length,
    bends.filter((p) => !lies(points, p)).length,
    touches(points),
    crossings(points),
  ];
}
