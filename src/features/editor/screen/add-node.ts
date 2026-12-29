import {
  clampPoint,
  clearCorner,
  freeCorner,
  newNodeCommand,
  NODE_WIDTH,
  nodeCornerAt,
  nodeHeight,
  placedNodes,
  SHEET_LAST,
  SNAP_STEP,
} from '../../../canvas';
import type { SheetRect } from '../../../common/types/canvas/geometry';
import type { NodeCornerAt } from '../../../common/types/canvas/keep-clear';
import type { Point } from '../../../common/types/canvas/point';
import type { EditorCommand } from '../../../common/types/editor/editor-command';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { ID_PREFIX, newId } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

/** How many cells of the rows after the start are looked at before the diagonal. */
const ROW_TRIES = 32;

const upToGrid = (value: number) => Math.ceil(value / SNAP_STEP) * SNAP_STEP;

/**
 * The cells of the grid of rows that fills `view`: columns one node wide and a grid step apart, rows
 * one node high and a grid step apart, aligned so that `start` is a cell, and a node keeps `SNAP_STEP`
 * from the edges of the view. No cell is beyond the sheet's limit. Null when the view has no room for
 * even one node, or does not hold `start`.
 */
function rowCells(start: Point, typeKey: string, view: SheetRect) {
  const colStep = upToGrid(NODE_WIDTH + SNAP_STEP);
  const rowStep = upToGrid(nodeHeight(typeKey) + SNAP_STEP);
  const span = (from: number, to: number, at: number, step: number) => {
    const first = Math.ceil((from - at) / step);
    const last = Math.floor((to - at) / step);

    return Array.from({ length: Math.max(last - first + 1, 0) }, (_, i) => at + (first + i) * step);
  };

  const xs = span(
    Math.max(view.left + SNAP_STEP, -SHEET_LAST),
    Math.min(view.right - SNAP_STEP - NODE_WIDTH, SHEET_LAST),
    start.x,
    colStep,
  );
  const ys = span(
    Math.max(view.top + SNAP_STEP, -SHEET_LAST),
    Math.min(view.bottom - SNAP_STEP - nodeHeight(typeKey), SHEET_LAST),
    start.y,
    rowStep,
  );
  const first = ys.indexOf(start.y) * xs.length + xs.indexOf(start.x);

  return xs.length === 0 || ys.length === 0 || first < 0 ? null : { xs, ys, first };
}

const covers = (corner: Point, typeKey: string, nodes: ReturnType<typeof placedNodes>) =>
  nodes.some(
    (n) =>
      corner.x < n.position.x + NODE_WIDTH &&
      corner.x + NODE_WIDTH > n.position.x &&
      corner.y < n.position.y + nodeHeight(n.typeKey) &&
      corner.y + nodeHeight(typeKey) > n.position.y,
  );

/**
 * The command that adds a node from the palette or the keyboard: centred on `center` (the middle of
 * the visible part of the sheet, in sheet coordinates). `cornerAt` says where the corner of a node
 * centred on a point goes (it keeps the node out from under the stamp). An unknown type adds nothing.
 *
 * Where the node goes when that place is taken depends on `view`, the visible part of the sheet:
 * - with it, the places are the cells of a grid of rows that fills the view, taken left to right, then
 *   the next row down, from the cell at the centre on and round to the top of the view again, so that
 *   repeated Enter lays out rows instead of a diagonal. A cell the stamp pushes `cornerAt` off is
 *   just another taken place. When the rows have no free cell (a small view, a zoomed-in sheet, or
 *   rows full), the layout goes back to the diagonal below, so that nodes never pile on one point;
 * - without it (or when it holds no cell), `freeCorner` finds the place: diagonally from the centre,
 *   kept in view by `cornerAt`, then around it; over a node when the view has no room left, never
 *   exactly on one.
 */
export function addNodeCommand(
  schema: SchemaFile,
  center: Point,
  typeKey: string,
  cornerAt: NodeCornerAt = nodeCornerAt,
  view?: SheetRect,
): EditorCommand | null {
  if (!isNodeTypeKey(typeKey)) {
    return null;
  }

  const asked = nodeCornerAt(center, typeKey);
  const clear = clearCorner(typeKey, cornerAt);
  const nodes = placedNodes(schema);

  if (view !== undefined) {
    // the rows are walked from where the first node goes
    const start = clampPoint(clear(asked));
    const cells = rowCells(start, typeKey, view);

    if (cells !== null) {
      const { xs, ys, first } = cells;

      for (let step = 0; step <= ROW_TRIES; step++) {
        const index = (first + step) % (xs.length * ys.length);
        const cell = {
          x: xs[index % xs.length] ?? start.x,
          y: ys[Math.floor(index / xs.length)] ?? start.y,
        };
        const corner = step === 0 ? start : clampPoint(clear(cell));

        if (!covers(corner, typeKey, nodes)) {
          return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
        }
      }
    }
  }

  const corner = freeCorner(asked, typeKey, nodes, clear);

  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
