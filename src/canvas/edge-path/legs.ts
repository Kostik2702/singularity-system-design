import type { OrthogonalPath, PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { Point } from '@/common/types/canvas/point';

/** East, south, west, north: the number of a direction indexes `DX` and `DY`; +2 is the opposite. */
export const DX = [1, 0, -1, 0] as const;
export const DY = [0, 1, 0, -1] as const;
export const DIRECTION_COUNT = DX.length;
export const OUT: Record<PathAnchor['side'], number> = { right: 0, bottom: 1, left: 2, top: 3 };

export function isHeading(from: Point, to: Point, direction: number) {
  return Math.sign(to.x - from.x) === DX[direction] && Math.sign(to.y - from.y) === DY[direction];
}

export function isOnLeg(from: Point, to: Point, point: Point): boolean {
  return isInRange(point.x, from.x, to.x) && isInRange(point.y, from.y, to.y);
}

/** Both ends included. */
function isInRange(value: number, one: number, other: number): boolean {
  return value >= Math.min(one, other) && value <= Math.max(one, other);
}

export function isRunningOverItself(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    for (let other = i + 1; other < points.length; other++) {
      if (isDrawnTwice(points, i, other)) {
        return true;
      }
    }
  }

  return false;
}

function isDrawnTwice(points: readonly Point[], end: number, otherEnd: number): boolean {
  const from = points[end - 1]!;
  const to = points[end]!;
  const otherFrom = points[otherEnd - 1]!;
  const otherTo = points[otherEnd]!;
  const isHorizontal = from.y === to.y && otherFrom.y === otherTo.y && from.y === otherFrom.y;

  if (isHorizontal && hasCommonWidth(points, end, otherEnd)) {
    return true;
  }

  const isVertical = from.x === to.x && otherFrom.x === otherTo.x && from.x === otherFrom.x;

  return isVertical && hasCommonHeight(points, end, otherEnd);
}

function hasCommonWidth(points: readonly Point[], end: number, otherEnd: number): boolean {
  const from = points[end - 1]!.x;
  const to = points[end]!.x;
  const otherFrom = points[otherEnd - 1]!.x;
  const otherTo = points[otherEnd]!.x;

  return (
    Math.min(Math.max(from, to), Math.max(otherFrom, otherTo)) >
    Math.max(Math.min(from, to), Math.min(otherFrom, otherTo))
  );
}

function hasCommonHeight(points: readonly Point[], end: number, otherEnd: number): boolean {
  const from = points[end - 1]!.y;
  const to = points[end]!.y;
  const otherFrom = points[otherEnd - 1]!.y;
  const otherTo = points[otherEnd]!.y;

  return (
    Math.min(Math.max(from, to), Math.max(otherFrom, otherTo)) >
    Math.max(Math.min(from, to), Math.min(otherFrom, otherTo))
  );
}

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
    // On a straight run in the same direction; a point where the line turns back on itself stays,
    // so that the line still passes through a bend the user put there
    const isStraight =
      previous !== undefined && next !== undefined && isStraightThrough(previous, point, next);

    if (!isStraight) {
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

function isStraightThrough(previous: Point, point: Point, next: Point): boolean {
  const isUpright =
    previous.x === point.x && point.x === next.x && (point.y - previous.y) * (next.y - point.y) > 0;
  const isLevel =
    previous.y === point.y && point.y === next.y && (point.x - previous.x) * (next.x - point.x) > 0;

  return isUpright || isLevel;
}

/** Halfway by length. */
export function middle(points: readonly Point[]): Pick<OrthogonalPath, 'labelX' | 'labelY'> {
  let rest = polylineLength(points) / 2;

  for (let i = 1; i < points.length; i++) {
    const start = points[i - 1];
    const end = points[i];

    if (start === undefined || end === undefined) {
      continue;
    }

    const length = legLength(start, end);

    if (rest <= length && length > 0) {
      const ratio = rest / length;

      return {
        labelX: start.x + (end.x - start.x) * ratio,
        labelY: start.y + (end.y - start.y) * ratio,
      };
    }

    rest -= length;
  }

  return { labelX: points[0]?.x ?? 0, labelY: points[0]?.y ?? 0 };
}

export function polylineLength(points: readonly Point[]): number {
  let total = 0;

  for (let i = 1; i < points.length; i++) {
    total += legLength(points[i - 1], points[i]);
  }

  return total;
}

export function legLength(start: Point | undefined, end: Point | undefined): number {
  return start === undefined || end === undefined
    ? 0
    : Math.abs(end.x - start.x) + Math.abs(end.y - start.y);
}
