import type { Node } from '@xyflow/react';
import type { FLOW_NODE_TYPE } from '@/canvas/flow-nodes';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { SchemaNodeData } from './node-look';
import type { Point } from './point';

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

export type FlowNodesConverter = (
  schema: SchemaFile,
  selectedIds: ReadonlySet<string>,
  dragged?: ReadonlyMap<string, Point>,
  renewed?: ReadonlyMap<string, number>,
) => SchemaFlowNode[];
