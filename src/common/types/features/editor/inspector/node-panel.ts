import type { SchemaNode } from '@/common/types/model/schema/schema';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { NODE_EDGE_DIRECTION } from '@/common/constants/features/editor/node-edge-direction';
import type { InspectorProps } from './inspector';

export type NodeEdgeDirection = ValueOf<typeof NODE_EDGE_DIRECTION>;

export interface NodeEdgesProps extends Pick<InspectorProps, 'schema' | 'onSelect'> {
  node: SchemaNode;
}

export interface NodePanelProps extends Pick<
  InspectorProps,
  'schema' | 'onUpdateNode' | 'onDelete' | 'onSelect'
> {
  node: SchemaNode;
}
