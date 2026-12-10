import { samePoints } from '../model';
import { orthogonalPath, polylineLength, type PathAnchor } from './edge-path';
import type { Point } from './geometry';
import { SNAP_STEP, WAYPOINT_LARGE_STEP, snapToGrid } from './metrics';
import { smoothStepCorners } from './xyflow-adapter';

export const snapPoint = (p: Point): Point => ({ x: snapToGrid(p.x), y: snapToGrid(p.y) });

/** The bends with the one at `index` put at `to`; every other bend stays as it is. */
export function movedWaypoint(waypoints: readonly Point[], index: number, to: Point): Point[] {
  return waypoints.map((p, i) => (i === index ? { x: to.x, y: to.y } : { x: p.x, y: p.y }));
}

export function withoutWaypoint(waypoints: readonly Point[], index: number): Point[] {
  return waypoints.filter((_, i) => i !== index).map(({ x, y }) => ({ x, y }));
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/**
 * Where an arrow key takes a bend: one grid step (`large`: `WAYPOINT_LARGE_STEP`) along the arrow,
 * snapped to the grid on that axis only, so that a bend that is off the grid on the other axis keeps
 * its line. `null` for a key that is not an arrow.
 */
export function nudgedWaypoint(p: Point, key: string, large: boolean): Point | null {
  const dir = ARROWS[key];
  if (dir === undefined) return null;
  const step = large ? WAYPOINT_LARGE_STEP : SNAP_STEP;
  return {
    x: dir[0] === 0 ? p.x : snapToGrid(p.x + dir[0] * step),
    y: dir[1] === 0 ? p.y : snapToGrid(p.y + dir[1] * step),
  };
}

/** `p` put into `list` where it lengthens the line through `list` least. */
function placed(source: PathAnchor, target: PathAnchor, list: readonly Point[], p: Point): Point[] {
  const copy = list.map(({ x, y }) => ({ x, y }));
  let chosen = 0;
  let shortest = Infinity;
  for (let k = 0; k <= copy.length; k++) {
    const candidate = [...copy.slice(0, k), p, ...copy.slice(k)];
    const total = polylineLength(orthogonalPath(source, target, candidate).points);
    if (total < shortest) {
      shortest = total;
      chosen = k;
    }
  }
  return [...copy.slice(0, chosen), p, ...copy.slice(chosen)];
}

/**
 * The bends of an edge with one more, put where `at` (a point of the sheet, not snapped) meets the
 * line that is drawn: on the nearest leg, at its own height or column and snapped to the grid along
 * the leg, so the line keeps its shape. The new bend goes into the list where it lengthens the line
 * least, which is the stretch it lies on. `null` when the line has no leg (both ends in one place).
 *
 * An edge without bends is drawn by React Flow's own route (a Z through the middle, an L), which
 * `orthogonalPath` does not give for an empty list. The rule there: the point alone, when
 * `orthogonalPath` through it draws the same corners as the automatic route; otherwise the corners of
 * the automatic route become bends too, with the new one among them.
 */
export function insertedWaypoints(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  at: Point,
): Point[] | null {
  const automatic = waypoints.length === 0;
  const corners = automatic ? smoothStepCorners(source, target).slice(1, -1) : [];
  const points = orthogonalPath(source, target, automatic ? corners : waypoints).points;
  let best: { distance: number; point: Point } | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) continue;
    const horizontal = a.y === b.y;
    const along = horizontal ? at.x : at.y;
    const from = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const to = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const clamped = Math.min(to, Math.max(from, snapToGrid(along)));
    const point = horizontal ? { x: clamped, y: a.y } : { x: a.x, y: clamped };
    const distance = Math.abs(at.x - point.x) + Math.abs(at.y - point.y);
    if (best === null || distance < best.distance) best = { distance, point };
  }
  if (best === null) return null;
  if (!automatic) return placed(source, target, waypoints, best.point);
  const alone = [best.point];
  if (samePoints(orthogonalPath(source, target, alone).points, points)) return alone;
  return placed(source, target, corners, best.point);
}
