import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { InspectorProps } from './inspector';
import type { ContractsEntryBlocked } from './contracts-entry';

export interface EdgePanelProps extends Pick<
  InspectorProps,
  'schema' | 'onUpdateEdge' | 'onDelete' | 'onSelect' | 'onResetBends' | 'entry' | 'onOpenContracts'
> {
  edge: SchemaEdge;
  /** Undefined: the step is done; a promise: the contracts are being read (`reversePending` tells the panel). */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /** A reversal of any edge waits for the contracts: the button is busy and does nothing, on this edge too. */
  reversePending?: boolean;
  blocked?: ContractsEntryBlocked;
}

export interface ReverseEdgeProps extends Pick<
  EdgePanelProps,
  'edge' | 'onReverseEdge' | 'reversePending'
> {
  /** The id of the words that say why a self-loop cannot be reversed. */
  hintId: string;
}
