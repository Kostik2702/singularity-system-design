import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import type { LineSpot } from '../common/types/canvas/waypoint-edit';
import { samePoints } from '../model';
import { orthogonalPath, polylineLength } from './edge-path';
import { isOnLeg } from './edge-path-legs';

/**
 * The bends of the line `points` with `clicked` (a point of its leg `leg`) among them, and as few of the
 * corners of the line made bends too as the line needs to be drawn as `points` again: each time the line
 * drawn through them parts from `points`, the corner where it parts becomes a bend. With every corner a
 * bend, each stretch between two of them is a straight piece of the line, so it is drawn as it was.
 * `null` when a bend is not on the line in the order of the list, or the line cannot be pinned.
 */
export function pinned(
  source: PathAnchor,
  target: PathAnchor,
  points: readonly Point[],
  waypoints: readonly Point[],
  leg: number,
  clicked: Point,
): Point[] | null {
  const along = distancesAlong(points);
  const spots = bendSpots(points, along, waypoints);

  if (spots === null) {
    return null;
  }

  spots.push({
    along: along[leg - 1]! + polylineLength([points[leg - 1]!, clicked]),
    point: clicked,
  });

  for (let tries = 0; tries < points.length; tries++) {
    const bends = inOrderAlong(spots);
    const drawn = orthogonalPath(source, target, bends).points;

    if (samePoints(drawn, points)) {
      return bends;
    }

    const corner = cornerToPin(points, drawn, along, spots);

    if (corner === null) {
      return null;
    }

    spots.push({ along: along[corner]!, point: points[corner]! });
  }

  return null;
}

/** How far along the line each of its points is. */
function distancesAlong(points: readonly Point[]): number[] {
  const along = [0];

  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + polylineLength([points[i - 1]!, points[i]!]));
  }

  return along;
}

/** Where on the line each bend is; `null` when one is not on it, or not in the order of the list. */
function bendSpots(
  points: readonly Point[],
  along: readonly number[],
  waypoints: readonly Point[],
): LineSpot[] | null {
  const spots: LineSpot[] = [];
  let i = 1;
  let passed = 0;

  for (const bend of waypoints) {
    let found = -1;

    for (; i < points.length; i++) {
      const from = points[i - 1]!;

      if (!isOnLeg(from, points[i]!, bend)) {
        continue;
      }

      const here = along[i - 1]! + polylineLength([from, bend]);

      if (here >= passed) {
        found = here;
        break;
      }
    }

    if (found < 0) {
      return null;
    }

    spots.push({ along: found, point: bend });
    passed = found;
  }

  return spots;
}

/** The bends at the spots, copied, in the order the line meets them. */
function inOrderAlong(spots: readonly LineSpot[]): Point[] {
  return [...spots]
    .sort((one, other) => one.along - other.along)
    .map(({ point }) => ({ x: point.x, y: point.y }));
}

/** The first corner from where `drawn` parts from the line on that is not a bend yet; `null` when none is left. */
function cornerToPin(
  points: readonly Point[],
  drawn: readonly Point[],
  along: readonly number[],
  spots: readonly LineSpot[],
): number | null {
  let corner = 1;

  while (
    corner < points.length - 1 &&
    drawn[corner]?.x === points[corner]!.x &&
    drawn[corner]?.y === points[corner]!.y
  ) {
    corner++;
  }

  while (corner < points.length - 1 && spots.some((spot) => spot.along === along[corner])) {
    corner++;
  }

  return corner >= points.length - 1 ? null : corner;
}
