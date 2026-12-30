import type {
  FlowNodesConverter,
  FlowNodeCacheEntry,
  FlowNodeView,
  SchemaFlowNode,
} from '@/common/types/canvas/flow-conversion/flow-nodes';
import type { FlowConversionSettings } from '@/common/types/canvas/flow-conversion/flow-conversion';
import type { SpokenNames } from '@/common/types/canvas/flow-conversion/spoken-names';
import type { SchemaFile, SchemaNode } from '@/common/types/model/schema/schema';
import { NODE_HANDLES, NO_DRAG, layoutPosition } from '@/canvas/geometry';
import { NODE_WIDTH } from '@/canvas/metrics';
import { nodeData, nodeHeight, canTakeEdges } from '@/canvas/node/node-look';
import { hasSameItems } from './same-items';
import { currentLanguage } from './spoken-names';

export const FLOW_NODE_TYPE = 'schema';

const NONE_RENEWED: ReadonlyMap<string, number> = new Map();

/**
 * A node with the same inputs comes back as the same object, and an unchanged list as the same array: React
 * Flow compares by reference. An undo hands out copies. See docs/code/canvas-lines.md.
 */
export function createFlowNodes(spoken: SpokenNames = currentLanguage): FlowNodesConverter {
  let entries = new Map<string, FlowNodeCacheEntry>();
  let previous: SchemaFlowNode[] = [];

  return (schema, selectedIds, { dragged = NO_DRAG, renewed = NONE_RENEWED } = {}) => {
    const next = new Map<string, FlowNodeCacheEntry>();
    const flows = schema.nodes.map((node) => {
      const { x, y } = dragged.get(node.id) ?? layoutPosition(schema, node.id);
      const selected = selectedIds.has(node.id);
      const renewal = renewed.get(node.id) ?? 0;
      const entry = entries.get(node.id);

      const isSameInput =
        entry !== undefined && isSameNode(entry, node) && isSamePlace(entry, x, y);

      if (isSameInput && entry.selected === selected && entry.renewal === renewal) {
        next.set(node.id, entry);

        return entry.flow;
      }

      const flow = buildFlowNode(node, { x, y, selected }, spoken);

      next.set(node.id, { name: node.name, type: node.type, x, y, selected, renewal, flow });

      return flow;
    });

    entries = next;

    if (hasSameItems(flows, previous)) {
      return previous;
    }

    previous = flows;

    return flows;
  };
}

function isSameNode(entry: FlowNodeCacheEntry, node: SchemaNode): boolean {
  return entry.name === node.name && entry.type === node.type;
}

function isSamePlace(entry: FlowNodeCacheEntry, x: number, y: number): boolean {
  return entry.x === x && entry.y === y;
}

function buildFlowNode(node: SchemaNode, view: FlowNodeView, spoken: SpokenNames): SchemaFlowNode {
  const height = nodeHeight(node.type);

  return {
    id: node.id,
    type: FLOW_NODE_TYPE,
    position: { x: view.x, y: view.y },
    data: nodeData(node),
    // The name is drawn inside the node, but a node that is labelled is read as that label alone
    ariaLabel: spoken.node(node.name),
    selected: view.selected,
    width: NODE_WIDTH,
    height,
    // The size is fixed, so there is nothing to measure; without it React Flow refuses to drag the node
    measured: { width: NODE_WIDTH, height },
    connectable: canTakeEdges(node.type),
    handles: canTakeEdges(node.type) ? NODE_HANDLES : [],
  };
}

/** All nodes made anew, for tests; the canvas uses `createFlowNodes`. */
export function toFlowNodes(
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  { dragged = NO_DRAG, spoken = currentLanguage }: FlowConversionSettings = {},
): SchemaFlowNode[] {
  return createFlowNodes(spoken)(schema, selectedIds, { dragged });
}
