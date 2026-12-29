import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import type { LineSpot, NearestLegPoint } from '../common/types/canvas/waypoint-edit';
import { samePoints } from '../model';
import { orthogonalPath, polylineLength } from './edge-path';
import { clampPoint, limitedMoves } from './sheet-limit';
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

/** Whether `p` lies on the horizontal or vertical leg from `a` to `b`. */
function onLeg(a: Point, b: Point, p: Point): boolean {
  return (
    p.x >= Math.min(a.x, b.x) &&
    p.x <= Math.max(a.x, b.x) &&
    p.y >= Math.min(a.y, b.y) &&
    p.y <= Math.max(a.y, b.y)
  );
}

/**
 * The bends of the line `points` with `p` (a point of its leg `leg`) among them, and as few of the
 * corners of the line made bends too as the line needs to be drawn as `points` again: each time the line
 * drawn through them parts from `points`, the corner where it parts becomes a bend. With every corner a
 * bend, each stretch between two of them is a straight piece of the line, so it is drawn as it was.
 * `null` when a bend is not on the line in the order of the list, or the line cannot be pinned.
 */
function pinned(
  source: PathAnchor,
  target: PathAnchor,
  points: readonly Point[],
  waypoints: readonly Point[],
  leg: number,
  p: Point,
): Point[] | null {
  // how far along the line each of its points is
  const along = [0];

  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + polylineLength([points[i - 1]!, points[i]!]));
  }

  const spots: LineSpot[] = [];
  let i = 1;
  let passed = 0;

  for (const w of waypoints) {
    let found = -1;

    for (; i < points.length; i++) {
      const a = points[i - 1]!;

      if (!onLeg(a, points[i]!, w)) {
        continue;
      }

      const here = along[i - 1]! + polylineLength([a, w]);

      if (here >= passed) {
        found = here;
        break;
      }
    }

    if (found < 0) {
      return null;
    }

    spots.push({ along: found, point: w });
    passed = found;
  }

  spots.push({ along: along[leg - 1]! + polylineLength([points[leg - 1]!, p]), point: p });
  const list = () =>
    [...spots].sort((m, n) => m.along - n.along).map(({ point }) => ({ x: point.x, y: point.y }));

  for (let tries = 0; tries < points.length; tries++) {
    const bends = list();
    const drawn = orthogonalPath(source, target, bends).points;

    if (samePoints(drawn, points)) {
      return bends;
    }

    let k = 1;

    while (k < points.length - 1 && drawn[k]?.x === points[k]!.x && drawn[k]?.y === points[k]!.y) {
      k++;
    }

    // the first corner from where the line parts on that is not a bend yet
    while (k < points.length - 1 && spots.some((s) => s.along === along[k])) {
      k++;
    }

    if (k >= points.length - 1) {
      return null;
    }

    spots.push({ along: along[k]!, point: points[k]! });
  }

  return null;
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
  let best: NearestLegPoint | null = null;

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];

    if (a === undefined || b === undefined) {
      continue;
    }

    const horizontal = a.y === b.y;
    const along = horizontal ? at.x : at.y;
    const from = horizontal ? Math.min(a.x, b.x) : Math.min(a.y, b.y);
    const to = horizontal ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const clamped = Math.min(to, Math.max(from, snapToGrid(along)));
    const point = horizontal ? { x: clamped, y: a.y } : { x: a.x, y: clamped };
    const distance = Math.abs(at.x - point.x) + Math.abs(at.y - point.y);

    if (best === null || distance < best.distance) {
      best = { distance, point, leg: i };
    }
  }

  if (best === null) {
    return null;
  }

  if (!automatic) {
    const { point, leg } = best;
    const ends = [points[leg - 1]!, points[leg]!]
      .filter((e) => e !== points[0] && e !== points[points.length - 1])
      .filter((e) => !waypoints.some((w) => w.x === e.x && w.y === e.y))
      .sort(
        (m, n) =>
          Math.abs(at.x - m.x) +
          Math.abs(at.y - m.y) -
          (Math.abs(at.x - n.x) + Math.abs(at.y - n.y)),
      );

    for (const spot of [point, ...ends]) {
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

  const alone = [best.point];

  if (samePoints(orthogonalPath(source, target, alone).points, points)) {
    return alone;
  }

  return placed(source, target, corners, best.point);
}
