import type { InspectorProps } from './inspector';
import type { SchemaNode } from '../../model/schema/schema';
import type { ValueOf } from '../../shared/value-of';
import type { NODE_EDGE_DIRECTION } from '../../../constants/features/node-edge-direction';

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
