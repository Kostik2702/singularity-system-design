import type { PathAnchor } from '@/common/types/canvas/edge-path';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import { SIDE } from '@/common/constants/canvas/side';
import { HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH } from './metrics';

/**
 * The node with its handle: React Flow ends the line on the outer edge of the handle. The line may start on
 * the border of this box but never goes inside.
 */
export function boxBehind(a: PathAnchor): SheetRect {
  const w = NODE_WIDTH + HANDLE_SIZE;
  const h = NODE_HEIGHT + HANDLE_SIZE;

  switch (a.side) {
    case SIDE.right:
      return { left: a.x - w, right: a.x, top: a.y - h / 2, bottom: a.y + h / 2 };
    case SIDE.left:
      return { left: a.x, right: a.x + w, top: a.y - h / 2, bottom: a.y + h / 2 };
    case SIDE.top:
      return { left: a.x - w / 2, right: a.x + w / 2, top: a.y, bottom: a.y + h };
    case SIDE.bottom:
      return { left: a.x - w / 2, right: a.x + w / 2, top: a.y - h, bottom: a.y };
  }
}

/** `from` and `to` are on one horizontal or vertical line. */
export function crosses(box: SheetRect, from: Point, to: Point): boolean {
  if (from.y === to.y) {
    return isBetween(from.y, box.top, box.bottom) && isReachingWidth(box, from, to);
  }

  return isBetween(from.x, box.left, box.right) && isReachingHeight(box, from, to);
}

/** The border is not inside. */
export function inside(box: SheetRect, point: Point): boolean {
  return isBetween(point.x, box.left, box.right) && isBetween(point.y, box.top, box.bottom);
}

function isBetween(value: number, low: number, high: number): boolean {
  return low < value && value < high;
}

function isReachingWidth(box: SheetRect, from: Point, to: Point): boolean {
  return Math.max(from.x, to.x) > box.left && Math.min(from.x, to.x) < box.right;
}

function isReachingHeight(box: SheetRect, from: Point, to: Point): boolean {
  return Math.max(from.y, to.y) > box.top && Math.min(from.y, to.y) < box.bottom;
}

/** Without the rings of the handles: the plain line may run along a node. */
export function bodiesOf(source: PathAnchor, target: PathAnchor): [SheetRect, SheetRect] {
  const half = HANDLE_SIZE / 2;
  const body = (a: PathAnchor): SheetRect => {
    const b = boxBehind(a);

    return {
      left: b.left + half,
      top: b.top + half,
      right: b.right - half,
      bottom: b.bottom - half,
    };
  };

  return [body(source), body(target)];
}

export function goesThroughNode(
  points: readonly Point[],
  source: PathAnchor,
  target: PathAnchor,
): boolean {
  const boxes = bodiesOf(source, target);

  return points.some((b, i) => i > 0 && boxes.some((box) => crosses(box, points[i - 1]!, b)));
}
