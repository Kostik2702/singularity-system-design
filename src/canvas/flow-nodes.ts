import type { Node } from '@xyflow/react';
import { i18n } from '../i18n';
import type { SchemaFile, SchemaNode } from '../model';
import { getNodeType, isNodeTypeKey, type ColorTokenName, type IconName } from '../model/registry';
import { NODE_HANDLES, NO_DRAG, layoutPosition, type Point } from './geometry';
import { NODE_HEIGHT, NODE_WIDTH, NOTE_HEIGHT } from './metrics';

/** Kept for `handlers.test.ts`, which is not RF-10's to change; the one point type is in `geometry.ts`. */
export type { Point } from './geometry';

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

/**
 * What a screen reader is told of the objects of the sheet. The converters keep what they made, so
 * this must keep its identity while the language stays: the sheet makes one per language and makes
 * the converters anew when it changes (`spokenNames` in canvas.tsx).
 */
export interface SpokenNames {
  node(name: string): string;
  /** `name` is the edge's own name; an edge without one is told by its ends alone. */
  edge(name: string | undefined, source: string, target: string): string;
}

/** For callers that do not choose a language: the app's current one. */
export const currentLanguage: SpokenNames = {
  node: (name) => i18n.t('editor.canvas.node', { name }),
  edge: (name, source, target) =>
    name === undefined
      ? i18n.t('editor.canvas.edgeUnnamed', { source, target })
      : i18n.t('editor.canvas.edge', { name, source, target }),
};

export type SchemaFlowNode = Node<SchemaNodeData, typeof FLOW_NODE_TYPE>;

function lookOf(typeKey: string): NodeLook {
  if (!isNodeTypeKey(typeKey)) return 'unknown';
  if (typeKey === 'external') return 'external';
  if (typeKey === 'note') return 'note';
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

/** What the object of a node depends on: when none of it changed, the object is reused. */
interface NodeEntry {
  name: string;
  type: string;
  x: number;
  y: number;
  selected: boolean;
  flow: SchemaFlowNode;
}

export type FlowNodes = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged?: ReadonlyMap<string, Point>,
) => SchemaFlowNode[];

/**
 * A converter of editor state to React Flow nodes that remembers what it returned: a node whose
 * inputs (name, type, position, selection) are the same as last time comes back as the very same
 * object, so React Flow, which compares nodes by reference, redraws only the nodes that changed.
 * The inputs are compared by value, not by the reference of the schema node: an undo hands out
 * copies of untouched nodes. Only the latest call is remembered, so removed nodes are not kept.
 * `dragged` holds positions of nodes that are being dragged right now; they live only in the canvas
 * until the drag ends. When no node changed, the previous array itself is returned.
 */
export function createFlowNodes(spoken: SpokenNames = currentLanguage): FlowNodes {
  let entries = new Map<string, NodeEntry>();
  let previous: SchemaFlowNode[] = [];
  return (schema, selectedIds, dragged = NO_DRAG) => {
    const next = new Map<string, NodeEntry>();
    const flows = schema.nodes.map((node) => {
      const { x, y } = dragged.get(node.id) ?? layoutPosition(schema, node.id);
      const selected = selectedIds.has(node.id);
      const entry = entries.get(node.id);
      if (
        entry !== undefined &&
        entry.name === node.name &&
        entry.type === node.type &&
        entry.x === x &&
        entry.y === y &&
        entry.selected === selected
      ) {
        next.set(node.id, entry);
        return entry.flow;
      }
      const flow = buildFlowNode(node, { x, y }, selected, spoken);
      next.set(node.id, { name: node.name, type: node.type, x, y, selected, flow });
      return flow;
    });
    entries = next;
    if (flows.length === previous.length && flows.every((flow, i) => flow === previous[i])) {
      return previous;
    }
    previous = flows;
    return flows;
  };
}

function buildFlowNode(
  node: SchemaNode,
  position: Point,
  selected: boolean,
  spoken: SpokenNames,
): SchemaFlowNode {
  const height = nodeHeight(node.type);
  return {
    id: node.id,
    type: FLOW_NODE_TYPE,
    position: { x: position.x, y: position.y },
    data: nodeData(node),
    // the name is drawn inside the node, but a node that is labelled is read as that label alone
    ariaLabel: spoken.node(node.name),
    selected,
    width: NODE_WIDTH,
    height,
    // the size is fixed, so there is nothing to measure; without it React Flow refuses to drag the node
    measured: { width: NODE_WIDTH, height },
    connectable: takesEdges(node.type),
    handles: takesEdges(node.type) ? NODE_HANDLES : [],
  };
}

/** Editor state -> React Flow nodes, all of them made anew; the canvas uses `createFlowNodes`. Exported for tests. */
export function toFlowNodes(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged: ReadonlyMap<string, Point> = NO_DRAG,
  spoken: SpokenNames = currentLanguage,
): SchemaFlowNode[] {
  return createFlowNodes(spoken)(schema, selectedIds, dragged);
}
