import { SNAP_STEP, newNodeCommand, nodeCornerAt, type Point } from '../../../canvas';
import type { EditorCommand } from '../../../editor';
import { ID_PREFIX, newId, type SchemaFile } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

const MAX_STEPS = 32;

/**
 * The command that adds a node from the palette or the keyboard: centred on `center` (the middle of
 * the visible part of the sheet, in sheet coordinates), and moved diagonally off any node that
 * already stands exactly there, so that repeated Enter does not stack the nodes. `cornerAt` says
 * where the corner of a node centred on a point goes (it keeps the node out from under the stamp).
 * An unknown type adds nothing.
 */
export function addNodeCommand(
  schema: SchemaFile,
  center: Point,
  typeKey: string,
  cornerAt: (center: Point, typeKey: string) => Point = nodeCornerAt,
): EditorCommand | null {
  if (!isNodeTypeKey(typeKey)) return null;
  const taken = new Set(Object.values(schema.layout.nodes).map((p) => `${p.x},${p.y}`));
  let corner = cornerAt(center, typeKey);
  // a corner that cannot move on (the edge of the view) would be taken for ever: give up after a few steps
  for (let step = 1; step <= MAX_STEPS && taken.has(`${corner.x},${corner.y}`); step++) {
    const shift = 2 * SNAP_STEP * step;
    corner = cornerAt({ x: center.x + shift, y: center.y + shift }, typeKey);
  }
  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
