import type { PathAnchor } from '../common/types/canvas/edge-path';
import type { Point } from '../common/types/canvas/point';
import { SIDE } from '../common/constants/canvas/side';
import { simplify } from './edge-path-legs';

/**
 * The plain line: two neighbouring points that share neither x nor y get a right angle between them,
 * and which way it turns is the rule:
 * - the first stretch (handle -> first bend) leaves the handle along its side: horizontal from a left
 *   or right handle, vertical from a top or bottom one;
 * - the last stretch (last bend -> handle) arrives along the side of the target handle: its last leg is
 *   horizontal into a left or right handle, vertical into a top or bottom one;
 * - a stretch between two bends turns first: its first leg is perpendicular to the leg before it;
 * - a stretch whose points already share an axis is a single straight leg.
 * Points that repeat, and points on a straight run between their neighbours, are dropped; a point where
 * the line turns back on itself stays. Without waypoints it is the two-leg or one-leg connection.
 */
export function directRoute(
  source: PathAnchor,
  target: PathAnchor,
  waypoints: readonly Point[],
): Point[] {
  const stops: Point[] = [source, ...waypoints, target];
  const raw: Point[] = [{ x: source.x, y: source.y }];
  // whether the leg that has just been drawn was horizontal; the source side stands in for the first
  let horizontal = isHorizontalSide(source.side);
  let first = true;

  for (let i = 1; i < stops.length; i++) {
    const from = stops[i - 1];
    const to = stops[i];

    if (from === undefined || to === undefined) {
      continue;
    }

    const last = i === stops.length - 1;

    if (from.x !== to.x && from.y !== to.y) {
      // true: the first leg is horizontal, to (b.x, a.y)
      let horizontalFirst: boolean;

      if (last) {
        horizontalFirst = !isHorizontalSide(target.side);
      } else if (first) {
        horizontalFirst = isHorizontalSide(source.side);
      } else {
        horizontalFirst = !horizontal;
      }

      raw.push(horizontalFirst ? { x: to.x, y: from.y } : { x: from.x, y: to.y });
      horizontal = !horizontalFirst;
    } else {
      horizontal = isLegHorizontal(from, to, horizontal);
    }

    raw.push({ x: to.x, y: to.y });
    first = false;
  }

  return simplify(raw);
}

function isHorizontalSide(side: PathAnchor['side']): boolean {
  return side === SIDE.left || side === SIDE.right;
}

/** Whether the straight leg from `a` to `b` is horizontal; a leg of no length leaves it `wasHorizontal`. */
function isLegHorizontal(from: Point, to: Point, wasHorizontal: boolean): boolean {
  if (from.y === to.y && from.x !== to.x) {
    return true;
  }

  if (from.x === to.x && from.y !== to.y) {
    return false;
  }

  return wasHorizontal;
}
