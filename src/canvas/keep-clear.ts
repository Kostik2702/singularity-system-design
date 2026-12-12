import { nodeCornerAt, type Point } from './geometry';
import { NODE_WIDTH, SNAP_STEP } from './metrics';
import { nodeHeight } from './node-look';

/** A rectangle of the sheet, in px of the sheet at 100%. */
export interface SheetRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

// `Math.ceil(-0.4)` is -0, which is not equal to 0 under Object.is
const noNegativeZero = (value: number) => (value === 0 ? 0 : value);
const floorToGrid = (value: number) => noNegativeZero(Math.floor(value / SNAP_STEP) * SNAP_STEP);
const ceilToGrid = (value: number) => noNegativeZero(Math.ceil(value / SNAP_STEP) * SNAP_STEP);

/**
 * The top-left corner for a node of this type centred on `center`, moved to where it is neither
 * partly outside `view` (the visible part of the sheet) nor partly under `stamp` (what lies over it),
 * and still on the grid. A node keeps `SNAP_STEP` from the edges of the view and from the stamp. A
 * corner that is already fine is the one `nodeCornerAt` gives; otherwise it moves by the least: into
 * the view first, then, if that lands it under the stamp, to the nearest side of the stamp (left,
 * right, above or below) that is inside the view. A view with no room for the node (or no side of
 * the stamp with room) leaves the corner as `nodeCornerAt` gives it.
 */
export function keepClear(
  center: Point,
  typeKey: string,
  view: SheetRect,
  stamp: SheetRect | null,
): Point {
  const start = nodeCornerAt(center, typeKey);
  const height = nodeHeight(typeKey);
  const minX = ceilToGrid(view.left + SNAP_STEP);
  const maxX = floorToGrid(view.right - SNAP_STEP - NODE_WIDTH);
  const minY = ceilToGrid(view.top + SNAP_STEP);
  const maxY = floorToGrid(view.bottom - SNAP_STEP - height);
  if (minX > maxX || minY > maxY) return start;

  const base = {
    x: Math.min(Math.max(start.x, minX), maxX),
    y: Math.min(Math.max(start.y, minY), maxY),
  };
  if (stamp === null) return base;

  const hitsStamp = (at: Point) =>
    at.x < stamp.right + SNAP_STEP &&
    at.x + NODE_WIDTH > stamp.left - SNAP_STEP &&
    at.y < stamp.bottom + SNAP_STEP &&
    at.y + height > stamp.top - SNAP_STEP;
  if (!hitsStamp(base)) return base;

  const sides: Point[] = [
    { x: floorToGrid(stamp.left - SNAP_STEP - NODE_WIDTH), y: base.y },
    { x: base.x, y: floorToGrid(stamp.top - SNAP_STEP - height) },
    { x: ceilToGrid(stamp.right + SNAP_STEP), y: base.y },
    { x: base.x, y: ceilToGrid(stamp.bottom + SNAP_STEP) },
  ];
  let best: Point | null = null;
  let bestShift = Infinity;
  for (const side of sides) {
    const inside = side.x >= minX && side.x <= maxX && side.y >= minY && side.y <= maxY;
    if (!inside || hitsStamp(side)) continue;
    const shift = Math.hypot(side.x - base.x, side.y - base.y);
    if (shift < bestShift) {
      best = side;
      bestShift = shift;
    }
  }
  return best ?? start;
}

function sheetRect(element: Element, toSheet: (screen: Point) => Point): SheetRect {
  const box = element.getBoundingClientRect();
  const topLeft = toSheet({ x: box.left, y: box.top });
  const bottomRight = toSheet({ x: box.right, y: box.bottom });
  return { left: topLeft.x, top: topLeft.y, right: bottomRight.x, bottom: bottomRight.y };
}

/**
 * `keepClear` for the elements on the screen: `view` is the element that shows the sheet, `stamp` the
 * one that lies over it. `toSheet` turns a client point into a sheet point and must not snap it. No
 * view (it is not drawn yet) leaves the corner as `nodeCornerAt` gives it.
 */
export function placeClear(
  center: Point,
  typeKey: string,
  view: Element | null,
  stamp: Element | null,
  toSheet: (screen: Point) => Point,
): Point {
  if (view === null) return nodeCornerAt(center, typeKey);
  return keepClear(center, typeKey, sheetRect(view, toSheet), stamp && sheetRect(stamp, toSheet));
}
