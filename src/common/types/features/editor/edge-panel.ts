import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { InspectorProps } from './inspector';
import type { ContractsEntryBlocked } from './contracts-entry';

export interface EdgePanelProps extends Pick<
  InspectorProps,
  'schema' | 'onUpdateEdge' | 'onDelete' | 'onSelect' | 'onResetBends' | 'entry' | 'onOpenContracts'
> {
  edge: SchemaEdge;
  /**
   * Undefined: the step is done. A promise: the contracts are being read, and `isReversePending`
   * tells the panel.
   */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /**
   * A reversal of any edge waits for the contracts: the button is busy and does nothing, on this
   * edge too.
   */
  isReversePending?: boolean;
  blocked?: ContractsEntryBlocked;
}

export interface ReverseEdgeProps extends Pick<
  EdgePanelProps,
  'edge' | 'onReverseEdge' | 'isReversePending'
> {
  /** The id of the text that says why a self-loop cannot be reversed. */
  hintId: string;
}
