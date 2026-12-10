import type { Position } from '@xyflow/react';
import type { Point } from './geometry';

/** Kept for `waypoint-handles.tsx`, which RF-13 owns; the one point type is `Point`. */
export type PathPoint = Point;

/** A handle of a node: where the line starts or ends, and the side of the node it sits on. */
export interface PathAnchor extends Point {
  /** The values of React Flow's `Position`, as strings, so that `Position.Left` and `'left'` both fit. */
  side: `${Position}`;
}

export interface OrthogonalPath {
  /** The SVG path: `M x y L x y ...`, with a `Q` curve at each right-angled corner when a radius is given. */
  path: string;
  /** The corner points of the polyline, the two ends included, without repeated or collinear points. */
  points: Point[];
  /** The middle of the polyline by length: where the name goes. */
  labelX: number;
  labelY: number;
}

const isHorizontalSide = (side: PathAnchor['side']) => side === 'left' || side === 'right';

/**
 * The line of an edge with manual bends: from the handle `source` through every point of `waypoints`
 * (absolute coordinates of the sheet, left where they are when a node moves) to the handle `target`,
 * all of its segments horizontal or vertical.
 *
 * Two neighbouring points that share neither x nor y get a right angle between them. Which way it
 * turns is the rule:
 * - the first stretch (handle -> first bend) leaves the handle along its side: horizontal from a left
 *   or right handle, vertical from a top or bottom one;
 * - the last stretch (last bend -> handle) arrives along the side of the target handle: its last leg is
 *   horizontal into a left or right handle, vertical into a top or bottom one;
 * - a stretch between two bends turns first: its first leg is perpendicular to the leg before it, so
 *   the line never doubles back over itself;
 * - a stretch whose points already share an axis is a single straight leg.
 *
 * Points that repeat, and points that lie on a straight run between their neighbours (the line goes on the same way), are dropped, so
 * no zero-length leg is left in the path. Without waypoints it is the plain two-leg or one-leg
 * connection between the handles by the same rule.
 *
 * With a `cornerRadius` above 0 every right-angled corner is rounded the way React Flow's smoothstep
 * rounds it: the leg before the corner stops `r` short of it, a quadratic curve runs through the corner
 * point, and the next leg starts `r` past it, where `r` is at most half of each of the two legs. A
 * point where the line turns back on itself stays a sharp corner. The label stays on the straight
 * polyline's middle (`points`), not on the rounded path.
 */
export function orthogonalPath(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  cornerRadius = 0,
): OrthogonalPath {
  const stops: Point[] = [source, ...waypoints, target];
  const raw: Point[] = [{ x: source.x, y: source.y }];
  // whether the leg that has just been drawn was horizontal; the source side stands in for the first
  let horizontal = isHorizontalSide(source.side);
  let first = true;
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (a === undefined || b === undefined) continue;
    const last = i === stops.length - 1;
    if (a.x !== b.x && a.y !== b.y) {
      // true: the first leg is horizontal, to (b.x, a.y)
      let horizontalFirst: boolean;
      if (last) horizontalFirst = !isHorizontalSide(target.side);
      else if (first) horizontalFirst = isHorizontalSide(source.side);
      else horizontalFirst = !horizontal;
      raw.push(horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y });
      horizontal = !horizontalFirst;
    } else if (a.y === b.y && a.x !== b.x) horizontal = true;
    else if (a.x === b.x && a.y !== b.y) horizontal = false;
    raw.push({ x: b.x, y: b.y });
    first = false;
  }
  const points = simplify(raw);
  return { path: toPath(points, cornerRadius), points, ...middle(points) };
}

/** Drops repeated points, then the points that sit on a straight run (same x or same y on both sides). */
function simplify(raw: readonly Point[]): Point[] {
  const distinct: Point[] = [];
  for (const p of raw) {
    const prev = distinct[distinct.length - 1];
    if (prev === undefined || prev.x !== p.x || prev.y !== p.y) distinct.push(p);
  }
  const out: Point[] = [];
  for (let i = 0; i < distinct.length; i++) {
    const p = distinct[i];
    if (p === undefined) continue;
    const prev = out[out.length - 1];
    const next = distinct[i + 1];
    // on a straight run in the same direction; a point where the line turns back on itself stays,
    // so that the line still passes through a bend the user put there
    const straight =
      prev !== undefined &&
      next !== undefined &&
      ((prev.x === p.x && p.x === next.x && (p.y - prev.y) * (next.y - p.y) > 0) ||
        (prev.y === p.y && p.y === next.y && (p.x - prev.x) * (next.x - p.x) > 0));
    if (!straight) out.push(p);
  }
  return out;
}

function toPath(points: readonly Point[], radius: number): string {
  const first = points[0];
  if (first === undefined) return '';
  let path = `M ${first.x} ${first.y}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (p === undefined) continue;
    const prev = points[i - 1];
    const next = points[i + 1];
    if (prev === undefined || next === undefined || !(radius > 0)) {
      path += ` L ${p.x} ${p.y}`;
      continue;
    }
    const turnsRight = (prev.x === p.x) !== (p.x === next.x);
    if (!turnsRight) {
      path += ` L ${p.x} ${p.y}`;
      continue;
    }
    const size = Math.min(legLength(prev, p) / 2, legLength(p, next) / 2, radius);
    const inX = Math.sign(p.x - prev.x);
    const inY = Math.sign(p.y - prev.y);
    const outX = Math.sign(next.x - p.x);
    const outY = Math.sign(next.y - p.y);
    path += ` L ${p.x - inX * size} ${p.y - inY * size} Q ${p.x} ${p.y} ${p.x + outX * size} ${p.y + outY * size}`;
  }
  return path;
}

/** The point halfway along the polyline by length. */
function middle(points: readonly Point[]): { labelX: number; labelY: number } {
  let rest = polylineLength(points) / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) continue;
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
  for (let i = 1; i < points.length; i++) total += legLength(points[i - 1], points[i]);
  return total;
}

/** The length of a horizontal or vertical leg. */
function legLength(a: Point | undefined, b: Point | undefined): number {
  return a === undefined || b === undefined ? 0 : Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
}
