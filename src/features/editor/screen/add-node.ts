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
} from '@/canvas';
import type { SheetRect } from '@/common/types/canvas/geometry';
import type { GridAxis, RowSearch } from '@/common/types/features/editor/add-node';
import type { PlacedNode } from '@/common/types/canvas/palette-drop';
import type { NodeCornerAt } from '@/common/types/canvas/keep-clear';
import type { Point } from '@/common/types/canvas/point';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ID_PREFIX, newId } from '@/model';
import { isNodeTypeKey } from '@/model/registry';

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
 * `null` when the view has no room for even one node, or does not hold `start`. See
 * docs/code/editing-session.md.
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
 * A taken place gives way to another cell of the `view`, so repeated Enter lays out rows, else to a
 * diagonal. An unknown type adds nothing. See docs/code/editing-session.md.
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
