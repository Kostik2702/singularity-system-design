import type { NodeLook, SchemaNodeData } from '@/common/types/canvas/node/node-look';
import type { SchemaNode } from '@/common/types/model/schema/schema';
import { NODE_LOOK } from '@/common/constants/canvas/node-look';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { getNodeType, isNodeTypeKey } from '@/model/registry';
import { NODE_HEIGHT, NOTE_HEIGHT } from '@/canvas/metrics';

function lookOf(typeKey: string): NodeLook {
  if (!isNodeTypeKey(typeKey)) {
    return NODE_LOOK.unknown;
  }

  if (typeKey === NODE_TYPE.external) {
    return NODE_LOOK.external;
  }

  if (typeKey === NODE_TYPE.note) {
    return NODE_LOOK.note;
  }

  return NODE_LOOK.standard;
}

/** The model owns the rule: a note takes none. */
export function canTakeEdges(typeKey: string): boolean {
  return getNodeType(typeKey).canTakeEdges;
}

export function nodeHeight(typeKey: string): number {
  return lookOf(typeKey) === NODE_LOOK.note ? NOTE_HEIGHT : NODE_HEIGHT;
}

export function nodeData(node: SchemaNode): SchemaNodeData {
  const { icon, colorToken } = getNodeType(node.type);

  return { name: node.name, typeKey: node.type, look: lookOf(node.type), icon, colorToken };
}
