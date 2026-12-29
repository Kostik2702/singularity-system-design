import type { SchemaNode } from '../model';
import { getNodeType, isNodeTypeKey, type ColorTokenName, type IconName } from '../model/registry';
import { NODE_HEIGHT, NOTE_HEIGHT } from './metrics';

/**
 * How the node is drawn. `unknown` is a type key the registry does not know: it is drawn with the
 * registry's generic description and a solid border, so only `external` has the dashed one.
 */
export type NodeLook = 'standard' | 'external' | 'note' | 'unknown';

export interface SchemaNodeData extends Record<string, unknown> {
  name: string;
  /** The type key exactly as stored in the file. */
  typeKey: string;
  look: NodeLook;
  icon: IconName;
  colorToken: ColorTokenName;
}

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
