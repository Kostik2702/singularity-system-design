import type { SchemaFile } from '../../../model';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  NOTE_HEIGHT,
  SNAP_STEP,
  snapToGrid,
} from '../../../canvas/metrics';
import { getNodeType, isNodeTypeKey } from '../../../model/registry';

export interface Point {
  x: number;
  y: number;
}

/**
 * Where a node added from the keyboard goes: centred on `center` (the middle of the visible part of
 * the sheet, in sheet coordinates; a note is taller than other nodes), snapped to the grid, and moved diagonally off any node that
 * already stands exactly there, so that repeated Enter does not stack the nodes.
 */
export function newNodePosition(schema: SchemaFile, center: Point, typeKey: string): Point {
  const isNote = isNodeTypeKey(typeKey) && !getNodeType(typeKey).semantic;
  let x = snapToGrid(center.x - NODE_WIDTH / 2);
  let y = snapToGrid(center.y - (isNote ? NOTE_HEIGHT : NODE_HEIGHT) / 2);
  const taken = new Set(Object.values(schema.layout.nodes).map((p) => `${p.x},${p.y}`));
  while (taken.has(`${x},${y}`)) {
    x += 2 * SNAP_STEP;
    y += 2 * SNAP_STEP;
  }
  return { x, y };
}
