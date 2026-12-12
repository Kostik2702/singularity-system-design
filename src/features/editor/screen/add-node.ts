import { freeCorner, newNodeCommand, nodeCornerAt, placedNodes, type Point } from '../../../canvas';
import type { EditorCommand } from '../../../editor';
import { ID_PREFIX, newId, type SchemaFile } from '../../../model';
import { isNodeTypeKey } from '../../../model/registry';

/**
 * The command that adds a node from the palette or the keyboard: centred on `center` (the middle of
 * the visible part of the sheet, in sheet coordinates), and moved diagonally off any node it would
 * cover, so that repeated Enter does not stack the nodes. `cornerAt` says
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
  const corner = freeCorner(cornerAt(center, typeKey), typeKey, placedNodes(schema), (shift) =>
    cornerAt({ x: center.x + shift, y: center.y + shift }, typeKey),
  );
  return newNodeCommand(newId(ID_PREFIX.node), typeKey, corner);
}
