import { SNAP_STEP, newNodeCommand, nodeCornerAt } from '../../../canvas';
import type { EditorCommand } from '../../../editor';
import { ID_PREFIX, newId, type SchemaFile } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

/**
 * The command that adds a node from the palette or the keyboard: centred on `center` (the middle of
 * the visible part of the sheet, in sheet coordinates), and moved diagonally off any node that
 * already stands exactly there, so that repeated Enter does not stack the nodes. An unknown type
 * adds nothing.
 */
export function addNodeCommand(
  schema: SchemaFile,
  center: Parameters<typeof nodeCornerAt>[0],
  typeKey: string,
): EditorCommand | null {
  if (!isNodeTypeKey(typeKey)) return null;
  const corner = nodeCornerAt(center, typeKey);
  const taken = new Set(Object.values(schema.layout.nodes).map((p) => `${p.x},${p.y}`));
  while (taken.has(`${corner.x},${corner.y}`)) {
    corner.x += 2 * SNAP_STEP;
    corner.y += 2 * SNAP_STEP;
  }
  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
