import type { PathAnchor } from '@/common/types/canvas/edge-path';
import type { Point } from '@/common/types/canvas/point';
import { SIDE } from '@/common/constants/canvas/side';
import { simplify } from './edge-path-legs';

/**
 * Two neighbouring points that share neither x nor y get a right angle between them; which way it turns
 * keeps the line straight out of the source and into the target. See docs/code/canvas-lines.md.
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

/** A leg of no length leaves it `wasHorizontal`. */
function isLegHorizontal(from: Point, to: Point, wasHorizontal: boolean): boolean {
  if (from.y === to.y && from.x !== to.x) {
    return true;
  }

  if (from.x === to.x && from.y !== to.y) {
    return false;
  }

  return wasHorizontal;
}
