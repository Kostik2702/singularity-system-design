import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import type { NearestLegPoint } from '../common/types/canvas/waypoint-edit';
import { samePoints } from '../model';
import { orthogonalPath, polylineLength } from './edge-path';
import { clampPoint, limitedMoves } from './sheet-limit';
import { SNAP_STEP, WAYPOINT_LARGE_STEP, snapToGrid } from './metrics';
import { pinned } from './waypoint-edit-pin';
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
 * its line, and no further than the sheet's limit (`limitedMoves`). `null` for a key that is not an arrow.
 */
export function nudgedWaypoint(p: Point, key: string, large: boolean): Point | null {
  const dir = ARROWS[key];

  if (dir === undefined) {
    return null;
  }

  const step = large ? WAYPOINT_LARGE_STEP : SNAP_STEP;
  const to = {
    x: dir[0] === 0 ? p.x : snapToGrid(p.x + dir[0] * step),
    y: dir[1] === 0 ? p.y : snapToGrid(p.y + dir[1] * step),
  };

  return limitedMoves([{ from: p, to }])[0]!;
}

/**
 * `p` put into `list` where the line through `list` stays as it is; when `p` is on no such place of the
 * list (it is not on the line), where it lengthens the line least.
 */
function placed(source: PathAnchor, target: PathAnchor, list: readonly Point[], p: Point): Point[] {
  const copy = list.map(({ x, y }) => ({ x, y }));
  const before = orthogonalPath(source, target, copy).points;
  let chosen = 0;
  let shortest = Infinity;

  for (let k = 0; k <= copy.length; k++) {
    const candidate = [...copy.slice(0, k), p, ...copy.slice(k)];
    const points = orthogonalPath(source, target, candidate).points;

    if (samePoints(points, before)) {
      chosen = k;
      break;
    }

    const total = polylineLength(points);

    if (total < shortest) {
      shortest = total;
      chosen = k;
    }
  }

  return [...copy.slice(0, chosen), p, ...copy.slice(chosen)];
}

const placeOf = ({ x, y }: Point) => `${x} ${y}`;

/**
 * The bends of `next` that are not among `had` brought inside the sheet's limit; those that come to the
 * place of another bend that way are left out. The bends the edge had stay where they are.
 */
function insideLimit(next: readonly Point[], had: readonly Point[]): Point[] {
  const old = new Set(had.map(placeOf));
  const clamped = next.map((p) => (old.has(placeOf(p)) ? p : clampPoint(p)));

  if (clamped.every((p, i) => placeOf(p) === placeOf(next[i]!))) {
    return clamped;
  }

  const taken = new Set(old);

  return clamped.filter((p, i) => {
    if (old.has(placeOf(next[i]!))) {
      return true;
    }

    const free = !taken.has(placeOf(p));

    taken.add(placeOf(p));

    return free;
  });
}

/**
 * The bends of an edge with one more, put where `at` (a point of the sheet, not snapped) meets the
 * line that is drawn: on the nearest leg, at its own height or column and snapped to the grid along
 * the leg, so the line keeps its shape. The new bend goes into the list where the line stays as it is.
 * `null` when the line has no leg (both ends in one place).
 *
 * A bend on the line can still make another line the one that is drawn (a shorter one that keeps the
 * rules of `orthogonalPath` through it, or the plain one when it keeps them). Then the bend goes to the
 * corner at an end of the leg, the one nearer the click first; and when that changes the line too, some
 * corners of the line become bends with the new one, as few as pin the line where it was (`pinned`),
 * the way the corners of the automatic route do below.
 *
 * An edge without bends is drawn by React Flow's own route (a Z through the middle, an L), which
 * `orthogonalPath` does not give for an empty list. The rule there: the point alone, when
 * `orthogonalPath` through it draws the same corners as the automatic route; otherwise the corners of
 * the automatic route become bends too, with the new one among them.
 *
 * Beyond the sheet's limit the new bends stand at it (`insideLimit`), and the line changes its shape.
 */
export function insertedWaypoints(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  at: Point,
): Point[] | null {
  const next = bendOnLine(source, target, waypoints, at);

  return next === null ? null : insideLimit(next, waypoints);
}

function bendOnLine(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  at: Point,
): Point[] | null {
  const automatic = waypoints.length === 0;
  const corners = automatic ? smoothStepCorners(source, target).slice(1, -1) : [];
  const points = orthogonalPath(source, target, automatic ? corners : waypoints).points;
  const best = nearestLegPoint(points, at);

  if (best === null) {
    return null;
  }

  if (!automatic) {
    return bendOnBentLine(source, target, waypoints, points, best, at);
  }

  const alone = [best.point];

  if (samePoints(orthogonalPath(source, target, alone).points, points)) {
    return alone;
  }

  return placed(source, target, corners, best.point);
}

/** The point of a leg of the line nearest to `at`, snapped to the grid along the leg. */
function nearestLegPoint(points: readonly Point[], at: Point): NearestLegPoint | null {
  let best: NearestLegPoint | null = null;

  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1];
    const to = points[i];

    if (from === undefined || to === undefined) {
      continue;
    }

    const point = legPointAt(from, to, at);
    const distance = stepsApart(at, point);

    if (best === null || distance < best.distance) {
      best = { distance, point, leg: i };
    }
  }

  return best;
}

/** The point of the leg from `start` to `end` at the height or column of `at`, snapped and kept on the leg. */
function legPointAt(start: Point, end: Point, at: Point): Point {
  const horizontal = start.y === end.y;
  const along = horizontal ? at.x : at.y;
  const from = horizontal ? Math.min(start.x, end.x) : Math.min(start.y, end.y);
  const to = horizontal ? Math.max(start.x, end.x) : Math.max(start.y, end.y);
  const clamped = Math.min(to, Math.max(from, snapToGrid(along)));

  return horizontal ? { x: clamped, y: start.y } : { x: start.x, y: clamped };
}

/** The length of the shortest right-angled way between two points. */
function stepsApart(one: Point, other: Point): number {
  return Math.abs(one.x - other.x) + Math.abs(one.y - other.y);
}

/** The bends of a line that has some (`points` is the line drawn) with the point `best` among them. */
function bendOnBentLine(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  points: readonly Point[],
  { point, leg }: NearestLegPoint,
  at: Point,
): Point[] {
  for (const spot of [point, ...freeLegEnds(points, waypoints, leg, at)]) {
    const next = placed(source, target, waypoints, { x: spot.x, y: spot.y });

    if (samePoints(orthogonalPath(source, target, next).points, points)) {
      return next;
    }
  }

  return (
    pinned(source, target, points, waypoints, leg, point) ??
    placed(source, target, waypoints, point)
  );
}

/** The corners at the ends of the leg that are no handle and no bend yet, the one nearer `at` first. */
function freeLegEnds(
  points: readonly Point[],
  waypoints: readonly Point[],
  leg: number,
  at: Point,
): Point[] {
  return [points[leg - 1]!, points[leg]!]
    .filter((end) => end !== points[0] && end !== points[points.length - 1])
    .filter((end) => !waypoints.some((bend) => bend.x === end.x && bend.y === end.y))
    .sort((one, other) => stepsApart(at, one) - stepsApart(at, other));
}
