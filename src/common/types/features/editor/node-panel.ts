import type { InspectorProps } from './inspector';
import type { SchemaNode } from '../../model/schema/schema';

export type NodeEdgeDirection = 'outgoing' | 'incoming' | 'both';

export interface NodeEdgesProps extends Pick<InspectorProps, 'schema' | 'onSelect'> {
  node: SchemaNode;
}

export interface NodePanelProps extends Pick<
  InspectorProps,
  'schema' | 'onUpdateNode' | 'onDelete' | 'onSelect'
> {
  node: SchemaNode;
}
