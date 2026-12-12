import {
  freeCorner,
  newNodeCommand,
  NODE_WIDTH,
  nodeCornerAt,
  nodeHeight,
  placedNodes,
  SNAP_STEP,
  type Point,
  type SheetRect,
} from '../../../canvas';
import type { EditorCommand } from '../../../editor';
import { ID_PREFIX, newId, type SchemaFile } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

const upToGrid = (value: number) => Math.ceil(value / SNAP_STEP) * SNAP_STEP;

/**
 * The cells of the grid of rows that fills `view`: columns one node wide and a grid step apart, rows
 * one node high and a grid step apart, aligned so that `start` is a cell, and a node keeps `SNAP_STEP`
 * from the edges of the view. Null when the view has no room for even one node, or does not hold
 * `start`.
 */
function rowCells(start: Point, typeKey: string, view: SheetRect) {
  const colStep = upToGrid(NODE_WIDTH + SNAP_STEP);
  const rowStep = upToGrid(nodeHeight(typeKey) + SNAP_STEP);
  const span = (from: number, to: number, at: number, step: number) => {
    const first = Math.ceil((from - at) / step);
    const last = Math.floor((to - at) / step);
    return Array.from({ length: Math.max(last - first + 1, 0) }, (_, i) => at + (first + i) * step);
  };
  const xs = span(view.left + SNAP_STEP, view.right - SNAP_STEP - NODE_WIDTH, start.x, colStep);
  const ys = span(
    view.top + SNAP_STEP,
    view.bottom - SNAP_STEP - nodeHeight(typeKey),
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
 * - without it (or when it holds no cell), the node is moved diagonally by two grid steps at a time
 *   (kept inside the view by `cornerAt`). When even that finds no free place, it takes the first
 *   place no node's corner stands on, else the last one tried: inside the view, possibly over a node.
 */
export function addNodeCommand(
  schema: SchemaFile,
  center: Point,
  typeKey: string,
  cornerAt: (center: Point, typeKey: string) => Point = nodeCornerAt,
  view?: SheetRect,
): EditorCommand | null {
  if (!isNodeTypeKey(typeKey)) return null;
  const start = cornerAt(center, typeKey);
  const cells = view === undefined ? null : rowCells(start, typeKey, view);
  const nodes = placedNodes(schema);
  const diagonal = (shift: number) =>
    cornerAt({ x: center.x + shift, y: center.y + shift }, typeKey);
  if (cells !== null) {
    const { xs, ys, first } = cells;
    const inRows = (shift: number): Point => {
      const index = (first + shift / (2 * SNAP_STEP)) % (xs.length * ys.length);
      const cell = {
        x: xs[index % xs.length] ?? start.x,
        y: ys[Math.floor(index / xs.length)] ?? start.y,
      };
      return cornerAt({ x: cell.x + NODE_WIDTH / 2, y: cell.y + nodeHeight(typeKey) / 2 }, typeKey);
    };
    const found = freeCorner(start, typeKey, nodes, inRows);
    if (!covers(found, typeKey, nodes))
      return newNodeCommand(newId(ID_PREFIX.node), typeKey, found);
  }
  const corner = freeCorner(start, typeKey, nodes, diagonal);
  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
