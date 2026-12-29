import type { BentLine, LineEnds, PathAnchor } from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
import type { DrawnBentLine, NearestLegPoint } from '@/common/types/canvas/waypoint-edit';
import { samePoints } from '@/model';
import { orthogonalPath, polylineLength } from './edge-path';
import { clampPoint, limitedMoves } from './sheet-limit';
import { SNAP_STEP, WAYPOINT_LARGE_STEP, snapToGrid } from './metrics';
import { pinned } from './waypoint-edit-pin';
import { smoothStepCorners } from './xyflow-adapter';

export function snapPoint(p: Point): Point {
  return { x: snapToGrid(p.x), y: snapToGrid(p.y) };
}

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
 * Snapped on the axis of the arrow only, so that a bend off the grid on the other axis keeps its line.
 * `large` is `WAYPOINT_LARGE_STEP`; `null` for a key that is not an arrow.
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

/** Where the line through `list` stays as it is; when `p` is not on it, where it lengthens the line least. */
function placed({ source, target }: LineEnds, list: readonly Point[], p: Point): Point[] {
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

function placeOf({ x, y }: Point) {
  return `${x} ${y}`;
}

/** A new bend that lands on another one is left out; the bends the edge had stay where they are. */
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
 * The new bend goes where the line keeps its shape, with corners of the line made bends too where the shape
 * would change. Beyond the sheet's limit it does change. See docs/code/canvas-lines.md.
 */
export function insertedWaypoints(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
  at: Point,
): Point[] | null {
  const next = bendOnLine({ source, target, waypoints }, at);

  return next === null ? null : insideLimit(next, waypoints);
}

function bendOnLine(line: BentLine, at: Point): Point[] | null {
  const { source, target, waypoints } = line;
  const automatic = waypoints.length === 0;
  const corners = automatic ? smoothStepCorners(source, target).slice(1, -1) : [];
  const points = orthogonalPath(source, target, automatic ? corners : waypoints).points;
  const best = nearestLegPoint(points, at);

  if (best === null) {
    return null;
  }

  if (!automatic) {
    return bendOnBentLine({ source, target, waypoints, points }, best, at);
  }

  const alone = [best.point];

  if (samePoints(orthogonalPath(source, target, alone).points, points)) {
    return alone;
  }

  return placed(line, corners, best.point);
}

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

function legPointAt(start: Point, end: Point, at: Point): Point {
  const horizontal = start.y === end.y;
  const along = horizontal ? at.x : at.y;
  const from = horizontal ? Math.min(start.x, end.x) : Math.min(start.y, end.y);
  const to = horizontal ? Math.max(start.x, end.x) : Math.max(start.y, end.y);
  const clamped = Math.min(to, Math.max(from, snapToGrid(along)));

  return horizontal ? { x: clamped, y: start.y } : { x: start.x, y: clamped };
}

function stepsApart(one: Point, other: Point): number {
  return Math.abs(one.x - other.x) + Math.abs(one.y - other.y);
}

function bendOnBentLine(line: DrawnBentLine, best: NearestLegPoint, at: Point): Point[] {
  const { source, target, waypoints, points } = line;
  const { point, leg } = best;

  for (const spot of [point, ...freeLegEnds(line, leg, at)]) {
    const next = placed(line, waypoints, { x: spot.x, y: spot.y });

    if (samePoints(orthogonalPath(source, target, next).points, points)) {
      return next;
    }
  }

  return pinned(line, best) ?? placed(line, waypoints, point);
}

/** The one nearer `at` first. */
function freeLegEnds({ points, waypoints }: DrawnBentLine, leg: number, at: Point): Point[] {
  return [points[leg - 1]!, points[leg]!]
    .filter((end) => end !== points[0] && end !== points[points.length - 1])
    .filter((end) => !waypoints.some((bend) => bend.x === end.x && bend.y === end.y))
    .sort((one, other) => stepsApart(at, one) - stepsApart(at, other));
}
