import type { SheetRect } from '@/common/types/canvas/geometry';
import type { NodeCornerAt, NodePlacing } from '@/common/types/canvas/keep-clear';
import type { Point } from '@/common/types/canvas/point';
import { nodeCornerAt } from './geometry';
import { NODE_WIDTH, SHEET_LAST, SNAP_STEP } from './metrics';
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
 * The top-left corner for a node of this type centred on `center`, moved to where it is neither
 * partly outside `view` (the visible part of the sheet) nor partly under `stamp` (what lies over it)
 * nor beyond the sheet's limit, and still on the grid. A node keeps `SNAP_STEP` from the edges of the
 * view and from the stamp. A corner that is already fine is the one `nodeCornerAt` gives; otherwise
 * it moves by the least: into the view first, then, if that lands it under the stamp, to the nearest
 * side of the stamp (left, right, above or below) that is inside the view. A view with no room for
 * the node inside the limit (or no side of the stamp with room) leaves the corner as `nodeCornerAt`
 * gives it, which may be beyond the limit.
 */
export function keepClear(
  center: Point,
  typeKey: string,
  view: SheetRect,
  stamp: SheetRect | null,
): Point {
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

  if (stamp === null || !liesUnder(base, height, stamp)) {
    return base;
  }

  return nearestBeside({ height, room }, stamp, base) ?? start;
}

/** Where the top-left corner of a node `height` high may be; no room when a side is past its opposite. */
function cornerRoom(view: SheetRect, height: number): SheetRect {
  // what is seen of the sheet ends at its limit: a corner brought back to it later could land under the stamp
  return {
    left: Math.max(ceilToGrid(view.left + SNAP_STEP), -SHEET_LAST),
    right: Math.min(floorToGrid(view.right - SNAP_STEP - NODE_WIDTH), SHEET_LAST),
    top: Math.max(ceilToGrid(view.top + SNAP_STEP), -SHEET_LAST),
    bottom: Math.min(floorToGrid(view.bottom - SNAP_STEP - height), SHEET_LAST),
  };
}

/** Whether a node with its corner at `at` is under the stamp or closer to it than `SNAP_STEP`. */
function liesUnder(at: Point, height: number, stamp: SheetRect): boolean {
  const meetsAcross = at.x < stamp.right + SNAP_STEP && at.x + NODE_WIDTH > stamp.left - SNAP_STEP;
  const meetsDown = at.y < stamp.bottom + SNAP_STEP && at.y + height > stamp.top - SNAP_STEP;

  return meetsAcross && meetsDown;
}

/** The corner beside a side of the stamp that is inside `room` and the least far from `base`. */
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
    if (!isInRoom(room, side) || liesUnder(side, height, stamp)) {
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
 * `keepClear` for the elements on the screen: `view` is the element that shows the sheet, `stamp` the
 * one that lies over it. `toSheet` turns a client point into a sheet point and must not snap it. Both
 * elements are measured here, once: the function returned is good for one action, however many places
 * it is asked about. No view (it is not drawn yet) gives `nodeCornerAt`.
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

  return (center, typeKey) => keepClear(center, typeKey, seen, over);
}
