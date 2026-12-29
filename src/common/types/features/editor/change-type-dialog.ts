import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import type { InspectorProps } from './inspector';

/** A change of the type of a node that would remove its edges. */
export interface TypeChange extends Pick<InspectorProps, 'schema'> {
  node: SchemaNode;
  /** The edges of the node: they go with the change. */
  edges: readonly SchemaEdge[];
  /** The picked type while the question is open; null - it is closed. */
  pendingType: string | null;
}

export interface ChangeTypeDialogProps extends TypeChange {
  onCancel(): void;
  onConfirm(): void;
}
