import type { OrthogonalPath, PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';

/** East, south, west, north: the number of a direction is the index into `DX` and `DY`; +2 is the opposite. */
export const DX = [1, 0, -1, 0] as const;
export const DY = [0, 1, 0, -1] as const;
export const OUT: Record<PathAnchor['side'], number> = { right: 0, bottom: 1, left: 2, top: 3 };

/** Whether the leg from `a` to `b` heads in direction `d`. */
export const heads = (a: Point, b: Point, d: number) =>
  Math.sign(b.x - a.x) === DX[d] && Math.sign(b.y - a.y) === DY[d];

/** Whether `point` lies on the horizontal or vertical leg from `from` to `to`. */
export function isOnLeg(from: Point, to: Point, point: Point): boolean {
  return isInRange(point.x, from.x, to.x) && isInRange(point.y, from.y, to.y);
}

/** Whether `value` lies from `one` to `other`, both included, whichever of them is the lower. */
function isInRange(value: number, one: number, other: number): boolean {
  return value >= Math.min(one, other) && value <= Math.max(one, other);
}

/** Whether two legs of the line lie on one line and share a stretch. */
export function runsOverItself(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const from = points[i - 1]!;
      const to = points[i]!;
      const otherFrom = points[j - 1]!;
      const otherTo = points[j]!;

      if (isDrawnTwice(from, to, otherFrom, otherTo)) {
        return true;
      }
    }
  }

  return false;
}

/** Whether the legs `from`-`to` and `otherFrom`-`otherTo` lie on one line and share a stretch of it. */
function isDrawnTwice(from: Point, to: Point, otherFrom: Point, otherTo: Point): boolean {
  const horizontal = from.y === to.y && otherFrom.y === otherTo.y && from.y === otherFrom.y;

  if (horizontal && haveCommonStretch(from.x, to.x, otherFrom.x, otherTo.x)) {
    return true;
  }

  const vertical = from.x === to.x && otherFrom.x === otherTo.x && from.x === otherFrom.x;

  return vertical && haveCommonStretch(from.y, to.y, otherFrom.y, otherTo.y);
}

/** Whether the ranges `from`-`to` and `otherFrom`-`otherTo` of one axis have more than a point in common. */
function haveCommonStretch(from: number, to: number, otherFrom: number, otherTo: number): boolean {
  return (
    Math.min(Math.max(from, to), Math.max(otherFrom, otherTo)) >
    Math.max(Math.min(from, to), Math.min(otherFrom, otherTo))
  );
}

/** Drops repeated points, then the points that sit on a straight run (same x or same y on both sides). */
export function simplify(raw: readonly Point[]): Point[] {
  const distinct = withoutRepeats(raw);
  const out: Point[] = [];

  for (let i = 0; i < distinct.length; i++) {
    const point = distinct[i];

    if (point === undefined) {
      continue;
    }

    const previous = out[out.length - 1];
    const next = distinct[i + 1];
    // on a straight run in the same direction; a point where the line turns back on itself stays,
    // so that the line still passes through a bend the user put there
    const straight =
      previous !== undefined && next !== undefined && isStraightThrough(previous, point, next);

    if (!straight) {
      out.push(point);
    }
  }

  return out;
}

function withoutRepeats(raw: readonly Point[]): Point[] {
  const distinct: Point[] = [];

  for (const point of raw) {
    const previous = distinct[distinct.length - 1];

    if (previous === undefined || previous.x !== point.x || previous.y !== point.y) {
      distinct.push(point);
    }
  }

  return distinct;
}

/** Whether the line goes on through `point` from `prev` to `next` the same way it came. */
function isStraightThrough(prev: Point, point: Point, next: Point): boolean {
  const upright =
    prev.x === point.x && point.x === next.x && (point.y - prev.y) * (next.y - point.y) > 0;
  const level =
    prev.y === point.y && point.y === next.y && (point.x - prev.x) * (next.x - point.x) > 0;

  return upright || level;
}

/** The point halfway along the polyline by length. */
export function middle(points: readonly Point[]): Pick<OrthogonalPath, 'labelX' | 'labelY'> {
  let rest = polylineLength(points) / 2;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];

    if (a === undefined || b === undefined) {
      continue;
    }

    const length = legLength(a, b);

    if (rest <= length && length > 0) {
      const t = rest / length;

      return { labelX: a.x + (b.x - a.x) * t, labelY: a.y + (b.y - a.y) * t };
    }

    rest -= length;
  }

  return { labelX: points[0]?.x ?? 0, labelY: points[0]?.y ?? 0 };
}

/** The length of the polyline through the points, its horizontal and vertical legs added up. */
export function polylineLength(points: readonly Point[]): number {
  let total = 0;

  for (let i = 1; i < points.length; i++) {
    total += legLength(points[i - 1], points[i]);
  }

  return total;
}

/** The length of a horizontal or vertical leg. */
export function legLength(a: Point | undefined, b: Point | undefined): number {
  return a === undefined || b === undefined ? 0 : Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
}
