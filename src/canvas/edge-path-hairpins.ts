import type {
  FirstHairpin,
  HairpinMoveCandidate,
  LineSurroundings,
} from '@/common/types/canvas/edge-path';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import { crosses } from './edge-path-boxes';
import { isOnLeg, polylineLength, runsOverItself } from './edge-path-legs';
import { SNAP_STEP } from './metrics';

/** Each move takes one hairpin away at least. */
const MOST_MOVES = 8;

/**
 * A leg is moved only when the line then has fewer hairpins and breaks nothing new: the rules of the line are
 * worth more than the grid step. See docs/code/canvas-lines.md.
 */
export function separated(
  points: Point[],
  bends: readonly Point[],
  boxes: readonly SheetRect[],
): Point[] {
  const around: LineSurroundings = { bends, boxes };
  let line = points;

  for (let move = 0; move < MOST_MOVES; move++) {
    const pairs = hairpins(line);
    const first = pairs[0];

    if (first === undefined) {
      return line;
    }

    const best = bestMove(around, line, { legs: first, count: pairs.length });

    if (best === null) {
      return line;
    }

    line = best.line;
  }

  return line;
}

/** `null` when neither move may be made. */
function bestMove(
  around: LineSurroundings,
  line: readonly Point[],
  { legs, count }: FirstHairpin,
): HairpinMoveCandidate | null {
  const worse = flaws(around, line);
  let best: HairpinMoveCandidate | null = null;

  for (const [leg, other] of [
    [legs[0], legs[1]],
    [legs[1], legs[0]],
  ] as const) {
    const moved = movedApart(line, leg, other);

    if (moved === null || flaws(around, moved).some((found, i) => found > worse[i]!)) {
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

function acrossAxis(points: readonly Point[], start: number, otherStart: number): 'x' | 'y' | null {
  const from = points[start]!;
  const to = points[start + 1]!;
  const otherFrom = points[otherStart]!;
  const otherTo = points[otherStart + 1]!;

  if (from.y === to.y && otherFrom.y === otherTo.y) {
    return 'y';
  }

  if (from.x === to.x && otherFrom.x === otherTo.x) {
    return 'x';
  }

  return null;
}

/**
 * The search cannot see hairpins: its grid lines lie 2 px apart where a bend, a node's frame and the middle
 * of a gap are close together. Legs on one line are not these, `runsOverItself` has them.
 */
export function hairpins(points: readonly Point[]): [number, number][] {
  const found: [number, number][] = [];

  for (let i = 0; i + 1 < points.length; i++) {
    for (let j = i + 1; j + 1 < points.length; j++) {
      const a = points[i]!;
      const b = points[i + 1]!;
      const c = points[j]!;
      const d = points[j + 1]!;
      const across = acrossAxis(points, i, j);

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

/** `k` is the first point of the leg; `null` when it cannot be moved. */
function shifted(points: readonly Point[], k: number, to: number): Point[] | null {
  // the first and the last leg start and end on a handle, and the legs next to the moved one are
  // stretched or shortened: they stay, with their direction
  if (k < 1 || k + 2 >= points.length) {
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

function lies(points: readonly Point[], point: Point): boolean {
  return points.some((to, i) => i > 0 && isOnLeg(points[i - 1]!, to, point));
}

/** A corner on a leg that does not end in it: the line touches itself there. */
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

/** Legs that follow one another are not counted. */
function crossings(points: readonly Point[]): number {
  let count = 0;

  for (let i = 1; i < points.length; i++) {
    for (let j = i + 2; j < points.length; j++) {
      const isFirstLevel = points[i - 1]!.y === points[i]!.y;
      const level = isFirstLevel ? i : j;
      const upright = isFirstLevel ? j : i;

      if (isCrossing(points, level, upright)) {
        count++;
      }
    }
  }

  return count;
}

function isCrossing(points: readonly Point[], levelEnd: number, uprightEnd: number): boolean {
  const levelFrom = points[levelEnd - 1]!;
  const levelTo = points[levelEnd]!;
  const uprightFrom = points[uprightEnd - 1]!;
  const uprightTo = points[uprightEnd]!;
  const isLevelAndUpright = levelFrom.y === levelTo.y && uprightFrom.x === uprightTo.x;

  return (
    isLevelAndUpright &&
    isStrictlyInRange(uprightFrom.x, levelFrom.x, levelTo.x) &&
    isStrictlyInRange(levelFrom.y, uprightFrom.y, uprightTo.y)
  );
}

/** Neither end included. */
function isStrictlyInRange(value: number, one: number, other: number): boolean {
  return value > Math.min(one, other) && value < Math.max(one, other);
}

/** `separated` compares these counts one by one, so their order does not matter. */
function flaws({ bends, boxes }: LineSurroundings, points: readonly Point[]): number[] {
  return [
    runsOverItself(points) ? 1 : 0,
    points.filter((b, i) => i > 0 && boxes.some((box) => crosses(box, points[i - 1]!, b))).length,
    bends.filter((p) => !lies(points, p)).length,
    touches(points),
    crossings(points),
  ];
}
