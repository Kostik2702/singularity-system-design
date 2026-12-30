import type { Node } from '@xyflow/react';
import type { FLOW_NODE_TYPE } from '@/canvas/flow-conversion/flow-nodes';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { SchemaNodeData } from '@/common/types/canvas/node/node-look';
import type { Point } from '@/common/types/canvas/point';

export type SchemaFlowNode = Node<SchemaNodeData, typeof FLOW_NODE_TYPE>;

/** What the object of a node depends on: when none of it changed, the object is reused. */
export interface FlowNodeCacheEntry {
  name: string;
  type: string;
  x: number;
  y: number;
  selected: boolean;
  renewal: number;
  flow: SchemaFlowNode;
}

export interface FlowNodeView extends Point {
  selected: boolean;
}

/** What the canvas holds over the schema: the places of dragged nodes and the counts of renewals. */
export interface FlowNodesLiveState {
  dragged?: ReadonlyMap<string, Point>;
  renewed?: ReadonlyMap<string, number>;
}

export type FlowNodesConverter = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  live?: FlowNodesLiveState,
) => SchemaFlowNode[];
