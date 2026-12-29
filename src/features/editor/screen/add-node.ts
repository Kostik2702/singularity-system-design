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
import type { GridAxis, RowSearch } from '../../../common/types/features/editor/add-node';
import type { PlacedNode } from '../../../common/types/canvas/palette-drop';
import type { NodeCornerAt } from '../../../common/types/canvas/keep-clear';
import type { Point } from '../../../common/types/canvas/point';
import type { EditorCommand } from '../../../common/types/editor/editor-command';
import type { SchemaFile } from '../../../common/types/model/schema/schema';
import { ID_PREFIX, newId } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

/** How many cells of the rows after the start are looked at before the diagonal. */
const ROW_TRIES = 32;

function upToGrid(value: number) {
  return Math.ceil(value / SNAP_STEP) * SNAP_STEP;
}

function placesBetween(from: number, to: number, axis: GridAxis): number[] {
  const { origin, step } = axis;
  const first = Math.ceil((from - origin) / step);
  const last = Math.floor((to - origin) / step);

  return Array.from(
    { length: Math.max(last - first + 1, 0) },
    (_, i) => origin + (first + i) * step,
  );
}

/**
 * The cells of the grid of rows that fills `view`: columns one node wide and a grid step apart, rows
 * one node high and a grid step apart, aligned so that `start` is a cell, and a node keeps `SNAP_STEP`
 * from the edges of the view. No cell is beyond the sheet's limit. Null when the view has no room for
 * even one node, or does not hold `start`.
 */
function rowCells(start: Point, typeKey: string, view: SheetRect) {
  const columnStep = upToGrid(NODE_WIDTH + SNAP_STEP);
  const rowStep = upToGrid(nodeHeight(typeKey) + SNAP_STEP);

  const columns = placesBetween(
    Math.max(view.left + SNAP_STEP, -SHEET_LAST),
    Math.min(view.right - SNAP_STEP - NODE_WIDTH, SHEET_LAST),
    { origin: start.x, step: columnStep },
  );
  const rows = placesBetween(
    Math.max(view.top + SNAP_STEP, -SHEET_LAST),
    Math.min(view.bottom - SNAP_STEP - nodeHeight(typeKey), SHEET_LAST),
    { origin: start.y, step: rowStep },
  );
  const first = rows.indexOf(start.y) * columns.length + columns.indexOf(start.x);

  return columns.length === 0 || rows.length === 0 || first < 0 ? null : { columns, rows, first };
}

function isOverlapping(corner: Point, typeKey: string, node: PlacedNode): boolean {
  const isOverAcross =
    corner.x < node.position.x + NODE_WIDTH && corner.x + NODE_WIDTH > node.position.x;

  return (
    isOverAcross &&
    corner.y < node.position.y + nodeHeight(node.typeKey) &&
    corner.y + nodeHeight(typeKey) > node.position.y
  );
}

/** The first free cell of the rows, from the cell of `start` on; null when the view holds none. */
function freeRowCorner(search: RowSearch): Point | null {
  const { start, typeKey, view, nodes, clear } = search;
  const cells = rowCells(start, typeKey, view);

  if (cells === null) {
    return null;
  }

  const { columns, rows, first } = cells;

  for (let step = 0; step <= ROW_TRIES; step++) {
    const index = (first + step) % (columns.length * rows.length);
    const cell = {
      x: columns[index % columns.length] ?? start.x,
      y: rows[Math.floor(index / columns.length)] ?? start.y,
    };
    const corner = step === 0 ? start : clampPoint(clear(cell));

    if (!nodes.some((node) => isOverlapping(corner, typeKey, node))) {
      return corner;
    }
  }

  return null;
}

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
    const rowCorner = freeRowCorner({ start, typeKey, view, nodes, clear });

    if (rowCorner !== null) {
      return newNodeCommand(newId(ID_PREFIX.node), typeKey, rowCorner);
    }
  }

  const corner = freeCorner(asked, typeKey, nodes, clear);

  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
