import type { PathAnchor } from '@/common/types/canvas/edge-path/edge-path';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { Point } from '@/common/types/canvas/point';
import { SIDE } from '@/common/constants/canvas/side';
import { HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH } from '@/canvas/metrics';

/**
 * The node with its handle: React Flow ends the line on the outer edge of the handle. The line may start on
 * the border of this box but never goes inside.
 */
export function boxBehind(anchor: PathAnchor): SheetRect {
  const width = NODE_WIDTH + HANDLE_SIZE;
  const height = NODE_HEIGHT + HANDLE_SIZE;

  switch (anchor.side) {
    case SIDE.right:
      return {
        left: anchor.x - width,
        right: anchor.x,
        top: anchor.y - height / 2,
        bottom: anchor.y + height / 2,
      };
    case SIDE.left:
      return {
        left: anchor.x,
        right: anchor.x + width,
        top: anchor.y - height / 2,
        bottom: anchor.y + height / 2,
      };
    case SIDE.top:
      return {
        left: anchor.x - width / 2,
        right: anchor.x + width / 2,
        top: anchor.y,
        bottom: anchor.y + height,
      };
    case SIDE.bottom:
      return {
        left: anchor.x - width / 2,
        right: anchor.x + width / 2,
        top: anchor.y - height,
        bottom: anchor.y,
      };
  }
}

/** `from` and `to` are on one horizontal or vertical line. */
export function isCrossingBox(box: SheetRect, from: Point, to: Point): boolean {
  if (from.y === to.y) {
    return isBetween(from.y, box.top, box.bottom) && isReachingWidth(box, from, to);
  }

  return isBetween(from.x, box.left, box.right) && isReachingHeight(box, from, to);
}

/** The border is not inside. */
export function isInsideBox(box: SheetRect, point: Point): boolean {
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
  const body = (anchor: PathAnchor): SheetRect => {
    const box = boxBehind(anchor);

    return {
      left: box.left + half,
      top: box.top + half,
      right: box.right - half,
      bottom: box.bottom - half,
    };
  };

  return [body(source), body(target)];
}

export function isGoingThroughNode(
  points: readonly Point[],
  source: PathAnchor,
  target: PathAnchor,
): boolean {
  const boxes = bodiesOf(source, target);

  return points.some(
    (point, i) => i > 0 && boxes.some((box) => isCrossingBox(box, points[i - 1]!, point)),
  );
}
