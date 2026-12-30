import type { Point } from '@/common/types/canvas/point';
import type {
  DrawnBentLine,
  LineMarks,
  LineSpot,
  NearestLegPoint,
} from '@/common/types/canvas/waypoints/waypoint-edit';
import { hasSamePoints } from '@/model';
import { orthogonalPath, polylineLength } from '@/canvas/edge-path/edge-path';
import { isOnLeg } from '@/canvas/edge-path/legs';

/**
 * Adds the bend and as few corners of the line as it needs to be drawn as before. `null` when a bend is not
 * on the line in order, or the line cannot be pinned. See docs/code/canvas-lines.md.
 */
export function pinned(line: DrawnBentLine, spot: NearestLegPoint): Point[] | null {
  const { points, waypoints } = line;
  const { leg, point: clicked } = spot;
  const along = distancesAlong(points);
  const spots = bendSpots(points, along, waypoints);

  if (spots === null) {
    return null;
  }

  spots.push({
    along: along[leg - 1]! + polylineLength([points[leg - 1]!, clicked]),
    point: clicked,
  });

  const marks: LineMarks = { along, spots };

  for (let tries = 0; tries < points.length; tries++) {
    const bends = inOrderAlong(spots);
    const drawn = orthogonalPath(line, bends).points;

    if (hasSamePoints(drawn, points)) {
      return bends;
    }

    const corner = cornerToPin(marks, points, drawn);

    if (corner === null) {
      return null;
    }

    spots.push({ along: along[corner]!, point: points[corner]! });
  }

  return null;
}

function distancesAlong(points: readonly Point[]): number[] {
  const along = [0];

  for (let i = 1; i < points.length; i++) {
    along.push(along[i - 1]! + polylineLength([points[i - 1]!, points[i]!]));
  }

  return along;
}

/** `null` when a bend is not on the line, or not in the order of the list. */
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

function inOrderAlong(spots: readonly LineSpot[]): Point[] {
  return [...spots]
    .sort((one, other) => one.along - other.along)
    .map(({ point }) => ({ x: point.x, y: point.y }));
}

function cornerToPin(
  { along, spots }: LineMarks,
  points: readonly Point[],
  drawn: readonly Point[],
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
