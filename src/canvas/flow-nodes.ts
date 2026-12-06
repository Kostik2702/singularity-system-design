import { Position, type Node, type NodeHandle } from '@xyflow/react';
import type { SchemaFile, SchemaNode } from '../model';
import { getNodeType, isNodeTypeKey, type ColorTokenName, type IconName } from '../model/registry';
import { HANDLE_SIZE, NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from './metrics';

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

/** A note is free text, not a part of the system: no edge starts or ends at it. */
export function takesEdges(typeKey: string): boolean {
  return lookOf(typeKey) !== 'note';
}

/** Height of the node of this type; a note is taller than the rest. */
export function nodeHeight(typeKey: string): number {
  return lookOf(typeKey) === 'note' ? NOTE_HEIGHT : NODE_HEIGHT;
}

const HALF = HANDLE_SIZE / 2;

/**
 * Where the four connection points of a node sit, in the node's own coordinates: centred on the
 * middle of each side. The node has a fixed size, so React Flow is told instead of measuring, and
 * an edge is drawn from the first frame (and in jsdom, which cannot measure).
 */
export const NODE_HANDLES: NodeHandle[] = [
  { id: Position.Top, position: Position.Top, x: NODE_WIDTH / 2 - HALF, y: -HALF },
  { id: Position.Right, position: Position.Right, x: NODE_WIDTH - HALF, y: NODE_HEIGHT / 2 - HALF },
  {
    id: Position.Bottom,
    position: Position.Bottom,
    x: NODE_WIDTH / 2 - HALF,
    y: NODE_HEIGHT - HALF,
  },
  { id: Position.Left, position: Position.Left, x: -HALF, y: NODE_HEIGHT / 2 - HALF },
].map((handle) => ({ ...handle, type: 'source', width: HANDLE_SIZE, height: HANDLE_SIZE }));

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
    const height = nodeHeight(node.type);
    const position = dragged.get(node.id) ?? layoutPosition(schema, node.id);
    return {
      id: node.id,
      type: FLOW_NODE_TYPE,
      position: { x: position.x, y: position.y },
      data: nodeData(node),
      selected: selectedIds.has(node.id),
      width: NODE_WIDTH,
      height,
      // the size is fixed, so there is nothing to measure; without it React Flow refuses to drag the node
      measured: { width: NODE_WIDTH, height },
      connectable: takesEdges(node.type),
      handles: takesEdges(node.type) ? NODE_HANDLES : [],
    };
  });
}
