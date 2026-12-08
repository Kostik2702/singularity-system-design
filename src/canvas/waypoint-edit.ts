import { getSmoothStepPath, type Position } from '@xyflow/react';
import { orthogonalPath, type PathAnchor, type PathPoint } from './edge-path';
import { SNAP_STEP, WAYPOINT_LARGE_STEP, snapToGrid } from './metrics';

export const snapPoint = (p: PathPoint): PathPoint => ({ x: snapToGrid(p.x), y: snapToGrid(p.y) });

/** The bends with the one at `index` put at `to`; every other bend stays as it is. */
export function movedWaypoint(
  waypoints: readonly PathPoint[],
  index: number,
  to: PathPoint,
): PathPoint[] {
  return waypoints.map((p, i) => (i === index ? { x: to.x, y: to.y } : { x: p.x, y: p.y }));
}

export function withoutWaypoint(waypoints: readonly PathPoint[], index: number): PathPoint[] {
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
export function nudgedWaypoint(p: PathPoint, key: string, large: boolean): PathPoint | null {
  const dir = ARROWS[key];
  if (dir === undefined) return null;
  const step = large ? WAYPOINT_LARGE_STEP : SNAP_STEP;
  return {
    x: dir[0] === 0 ? p.x : snapToGrid(p.x + dir[0] * step),
    y: dir[1] === 0 ? p.y : snapToGrid(p.y + dir[1] * step),
  };
}

const length = (points: readonly PathPoint[]) =>
  points.reduce((sum, p, i) => {
    const prev = points[i - 1];
    return prev === undefined ? sum : sum + Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
  }, 0);

/**
 * The corners of the line React Flow draws for an edge without bends (flow-edge.tsx), ends included:
 * its own path with the rounding off, read back as points.
 */
function automaticCorners(source: PathAnchor, target: PathAnchor): PathPoint[] {
  const [path] = getSmoothStepPath({
    sourceX: source.x,
    sourceY: source.y,
    sourcePosition: source.side as Position,
    targetX: target.x,
    targetY: target.y,
    targetPosition: target.side as Position,
    borderRadius: 0,
  });
  const numbers = (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const corners: PathPoint[] = [];
  for (let i = 0; i + 1 < numbers.length; i += 2) {
    const p = { x: numbers[i] ?? 0, y: numbers[i + 1] ?? 0 };
    const last = corners[corners.length - 1];
    if (last === undefined || last.x !== p.x || last.y !== p.y) corners.push(p);
  }
  return corners;
}

const samePoints = (a: readonly PathPoint[], b: readonly PathPoint[]) =>
  a.length === b.length && a.every((p, i) => p.x === b[i]?.x && p.y === b[i]?.y);

/** `p` put into `list` where it lengthens the line through `list` least. */
function placed(
  source: PathAnchor,
  target: PathAnchor,
  list: readonly PathPoint[],
  p: PathPoint,
): PathPoint[] {
  const copy = list.map(({ x, y }) => ({ x, y }));
  let chosen = 0;
  let shortest = Infinity;
  for (let k = 0; k <= copy.length; k++) {
    const candidate = [...copy.slice(0, k), p, ...copy.slice(k)];
    const total = length(orthogonalPath(source, target, candidate).points);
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
  waypoints: readonly PathPoint[],
  at: PathPoint,
): PathPoint[] | null {
  const automatic = waypoints.length === 0;
  const corners = automatic ? automaticCorners(source, target).slice(1, -1) : [];
  const points = orthogonalPath(source, target, automatic ? corners : waypoints).points;
  let best: { distance: number; point: PathPoint } | null = null;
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
