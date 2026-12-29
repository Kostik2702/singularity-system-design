import type { Node } from '@xyflow/react';
import type { SchemaFile, SchemaNode } from '../model';
import { NODE_HANDLES, NO_DRAG, layoutPosition, type Point } from './geometry';
import { NODE_WIDTH } from './metrics';
import { nodeData, nodeHeight, takesEdges, type SchemaNodeData } from './node-look';
import { currentLanguage, type SpokenNames } from './spoken-names';

export const FLOW_NODE_TYPE = 'schema';

export type SchemaFlowNode = Node<SchemaNodeData, typeof FLOW_NODE_TYPE>;

/** What the object of a node depends on: when none of it changed, the object is reused. */
interface NodeEntry {
  name: string;
  type: string;
  x: number;
  y: number;
  selected: boolean;
  renewal: number;
  flow: SchemaFlowNode;
}

export type FlowNodes = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged?: ReadonlyMap<string, Point>,
  renewed?: ReadonlyMap<string, number>,
) => SchemaFlowNode[];

const NONE_RENEWED: ReadonlyMap<string, number> = new Map();

/**
 * A converter of editor state to React Flow nodes that remembers what it returned: a node whose
 * inputs (name, type, position, selection) are the same as last time comes back as the very same
 * object, so React Flow, which compares nodes by reference, redraws only the nodes that changed.
 * The inputs are compared by value, not by the reference of the schema node: an undo hands out
 * copies of untouched nodes. Only the latest call is remembered, so removed nodes are not kept.
 * `dragged` holds positions of nodes that are being dragged right now; they live only in the canvas
 * until the drag ends. A node whose count in `renewed` went up comes back as a new object with nothing
 * else changed. When no node changed, the previous array itself is returned.
 */
export function createFlowNodes(spoken: SpokenNames = currentLanguage): FlowNodes {
  let entries = new Map<string, NodeEntry>();
  let previous: SchemaFlowNode[] = [];

  return (schema, selectedIds, dragged = NO_DRAG, renewed = NONE_RENEWED) => {
    const next = new Map<string, NodeEntry>();
    const flows = schema.nodes.map((node) => {
      const { x, y } = dragged.get(node.id) ?? layoutPosition(schema, node.id);
      const selected = selectedIds.has(node.id);
      const renewal = renewed.get(node.id) ?? 0;
      const entry = entries.get(node.id);

      if (
        entry !== undefined &&
        entry.name === node.name &&
        entry.type === node.type &&
        entry.x === x &&
        entry.y === y &&
        entry.selected === selected &&
        entry.renewal === renewal
      ) {
        next.set(node.id, entry);

        return entry.flow;
      }

      const flow = buildFlowNode(node, { x, y }, selected, spoken);

      next.set(node.id, { name: node.name, type: node.type, x, y, selected, renewal, flow });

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
