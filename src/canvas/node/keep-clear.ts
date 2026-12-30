import type { SheetRect } from '@/common/types/canvas/geometry';
import type { ClearView, NodeCornerAt, NodePlacing } from '@/common/types/canvas/node/keep-clear';
import type { Point } from '@/common/types/canvas/point';
import { nodeCornerAt } from '@/canvas/geometry';
import { NODE_WIDTH, SHEET_LAST, SNAP_STEP } from '@/canvas/metrics';
import { nodeHeight } from './node-look';

// `Math.ceil(-0.4)` is -0, which is not equal to 0 under Object.is
function noNegativeZero(value: number) {
  return value === 0 ? 0 : value;
}

function floorToGrid(value: number) {
  return noNegativeZero(Math.floor(value / SNAP_STEP) * SNAP_STEP);
}

function ceilToGrid(value: number) {
  return noNegativeZero(Math.ceil(value / SNAP_STEP) * SNAP_STEP);
}

/**
 * The new node must be seen: in `view`, off `stamp` (what lies over it), inside the sheet's limit and on the
 * grid, moved by the least. With no room for that it stays at `nodeCornerAt`, even beyond the limit.
 */
export function keepClear(center: Point, typeKey: string, { view, stamp }: ClearView): Point {
  const start = nodeCornerAt(center, typeKey);
  const height = nodeHeight(typeKey);
  const room = cornerRoom(view, height);

  if (room.left > room.right || room.top > room.bottom) {
    return start;
  }

  const base = {
    x: Math.min(Math.max(start.x, room.left), room.right),
    y: Math.min(Math.max(start.y, room.top), room.bottom),
  };

  if (stamp === null || !isUnderStamp(base, height, stamp)) {
    return base;
  }

  return nearestBeside({ height, room }, stamp, base) ?? start;
}

/** A side past its opposite means no room. */
function cornerRoom(view: SheetRect, height: number): SheetRect {
  // What is seen of the sheet ends at its limit: a corner brought back to it later could land under the stamp
  return {
    left: Math.max(ceilToGrid(view.left + SNAP_STEP), -SHEET_LAST),
    right: Math.min(floorToGrid(view.right - SNAP_STEP - NODE_WIDTH), SHEET_LAST),
    top: Math.max(ceilToGrid(view.top + SNAP_STEP), -SHEET_LAST),
    bottom: Math.min(floorToGrid(view.bottom - SNAP_STEP - height), SHEET_LAST),
  };
}

function isUnderStamp(at: Point, height: number, stamp: SheetRect): boolean {
  const isMeetingAcross =
    at.x < stamp.right + SNAP_STEP && at.x + NODE_WIDTH > stamp.left - SNAP_STEP;
  const isMeetingDown = at.y < stamp.bottom + SNAP_STEP && at.y + height > stamp.top - SNAP_STEP;

  return isMeetingAcross && isMeetingDown;
}

function nearestBeside({ height, room }: NodePlacing, stamp: SheetRect, base: Point): Point | null {
  const sides: Point[] = [
    { x: floorToGrid(stamp.left - SNAP_STEP - NODE_WIDTH), y: base.y },
    { x: base.x, y: floorToGrid(stamp.top - SNAP_STEP - height) },
    { x: ceilToGrid(stamp.right + SNAP_STEP), y: base.y },
    { x: base.x, y: ceilToGrid(stamp.bottom + SNAP_STEP) },
  ];
  let best: Point | null = null;
  let bestShift = Infinity;

  for (const side of sides) {
    if (!isInRoom(room, side) || isUnderStamp(side, height, stamp)) {
      continue;
    }

    const shift = Math.hypot(side.x - base.x, side.y - base.y);

    if (shift < bestShift) {
      best = side;
      bestShift = shift;
    }
  }

  return best;
}

function isInRoom(room: SheetRect, at: Point): boolean {
  const isAcross = at.x >= room.left && at.x <= room.right;
  const isDown = at.y >= room.top && at.y <= room.bottom;

  return isAcross && isDown;
}

function sheetRect(element: Element, toSheet: (screen: Point) => Point): SheetRect {
  const box = element.getBoundingClientRect();
  const topLeft = toSheet({ x: box.left, y: box.top });
  const bottomRight = toSheet({ x: box.right, y: box.bottom });

  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}

/**
 * `toSheet` must not snap the point. Both elements are measured once, here: the returned function is good for
 * one action. Without a view (not drawn yet) it gives `nodeCornerAt`.
 */
export function placeClear(
  view: Element | null,
  stamp: Element | null,
  toSheet: (screen: Point) => Point,
): NodeCornerAt {
  if (view === null) {
    return nodeCornerAt;
  }

  const seen = sheetRect(view, toSheet);
  const over = stamp && sheetRect(stamp, toSheet);
  const visible: ClearView = { view: seen, stamp: over };

  return (center, typeKey) => keepClear(center, typeKey, visible);
}
