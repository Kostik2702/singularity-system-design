import type { Node } from '@xyflow/react';
import type { SchemaFile, SchemaNode } from '../model';
import { getNodeType, isNodeTypeKey, type ColorTokenName, type IconName } from '../model/registry';
import { NODE_HEIGHT, NODE_WIDTH } from './metrics';

export const FLOW_NODE_TYPE = 'schema';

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

export type SchemaFlowNode = Node<SchemaNodeData, typeof FLOW_NODE_TYPE>;

export interface Point {
  x: number;
  y: number;
}

const ORIGIN: Point = { x: 0, y: 0 };

function lookOf(typeKey: string): NodeLook {
  if (!isNodeTypeKey(typeKey)) return 'unknown';
  if (typeKey === 'external') return 'external';
  if (typeKey === 'note') return 'note';
  return 'standard';
}

export function nodeData(node: SchemaNode): SchemaNodeData {
  const { icon, colorToken } = getNodeType(node.type);
  return { name: node.name, typeKey: node.type, look: lookOf(node.type), icon, colorToken };
}

/** Where the editor says the node is; a node without a layout entry sits at the origin. */
export function layoutPosition(schema: SchemaFile, id: string): Point {
  const nodes = schema.layout.nodes;
  // own keys only: a node called "constructor" must not read Object.prototype
  return Object.hasOwn(nodes, id) ? (nodes[id] ?? ORIGIN) : ORIGIN;
}

/**
 * Editor state -> React Flow nodes. `dragged` holds positions of nodes that are being dragged right
 * now; they live only in the canvas until the drag ends.
 */
export function toFlowNodes(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged: ReadonlyMap<string, Point> = new Map(),
): SchemaFlowNode[] {
  return schema.nodes.map((node) => {
    const position = dragged.get(node.id) ?? layoutPosition(schema, node.id);
    return {
      id: node.id,
      type: FLOW_NODE_TYPE,
      position: { x: position.x, y: position.y },
      data: nodeData(node),
      selected: selectedIds.has(node.id),
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      // the size is fixed, so there is nothing to measure; without it React Flow refuses to drag the node
      measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
      connectable: false,
    };
  });
}
