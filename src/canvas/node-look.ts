import type { NodeLook, SchemaNodeData } from '../common/types/canvas/node-look';
import type { SchemaNode } from '../common/types/model/schema/schema';
import { getNodeType, isNodeTypeKey } from '../model/registry';
import { NODE_HEIGHT, NOTE_HEIGHT } from './metrics';

function lookOf(typeKey: string): NodeLook {
  if (!isNodeTypeKey(typeKey)) {
    return 'unknown';
  }

  if (typeKey === 'external') {
    return 'external';
  }

  if (typeKey === 'note') {
    return 'note';
  }

  return 'standard';
}

/** Whether an edge may start or end at a node of this type; the model owns the rule (a note takes none). */
export function takesEdges(typeKey: string): boolean {
  return getNodeType(typeKey).takesEdges;
}

/** Height of the node of this type; a note is taller than the rest. */
export function nodeHeight(typeKey: string): number {
  return lookOf(typeKey) === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;
}

export function nodeData(node: SchemaNode): SchemaNodeData {
  const { icon, colorToken } = getNodeType(node.type);

  return { name: node.name, typeKey: node.type, look: lookOf(node.type), icon, colorToken };
}
