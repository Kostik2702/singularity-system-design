import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { NodePatch, EdgePatch } from '@/common/types/model/operation-args';
import type { ContractsEntryBlocked } from './contracts-entry';
import type { InspectorSchema, InspectorEntry } from './inspector-view';

export interface InspectorProps {
  /** Only nodes and edges: the panel does not read the layout. */
  schema: InspectorSchema;
  selection: EditorSelection;
  /** The patch holds only changed fields; `props` comes whole (old values plus the edit). */
  onUpdateNode(id: string, patch: NodePatch): void;
  onUpdateEdge(id: string, patch: EdgePatch): void;
  onDelete(selection: EditorSelection): void;
  onSelect(selection: EditorSelection): void;
  /** One history step back to the automatic route; only an edge with bends has the button. */
  onResetBends?(id: string): void;
  /**
   * One history step. Returns a promise while the contracts are read; without a handler there is no
   * button.
   */
  onReverseEdge?(id: string): Promise<void> | undefined;
  /** A reversal waits for the contracts: the button of every edge is busy. */
  isReversePending?: boolean;
  /** Without it or without `onOpenContracts` there is no contracts entry. */
  entry?: InspectorEntry;
  contractsBlocked?: ContractsEntryBlocked;
  onOpenContracts?(selection: ContractSelection): void;
}
