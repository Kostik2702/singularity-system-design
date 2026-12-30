import type { ContractsFrameParts } from '@/common/types/features/contracts/contracts-screen';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import type { EditorStore } from '@/common/types/editor/store';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { EditorSession } from '@/common/types/features/editor/session/editor-session';
import type { Session } from '@/common/types/features/editor/session/project-session';

export interface ContractsBranchProps {
  model: EditorSession;
  session: Session;
  isAutosaveOn: boolean;
  onToggleAutosave(): void;
  selection: ContractSelection;
  onSelectionChange(next: ContractSelection): void;
  onExit(): void;
  /**
   * True while a reversal waits for the contracts, and the history stays still. Asked at the moment
   * of the call.
   */
  isReversalHeld?(): boolean;
  /** The same wait as a value, to draw the history buttons. */
  isReversalPending?: boolean;
  /** One export window state for both views, held above them. */
  isExportOpen?: boolean;
  onExportOpen?(open: boolean): void;
}

export interface ContractsBranchFrameProps extends ContractsBranchProps {
  parts: ContractsFrameParts;
  onStep(kind: ValueOf<typeof HISTORY_STEP>, edgeIds: readonly string[]): void;
}

export interface ContractsCount {
  count: number;
  /** The count is of messages (a queue, a chain), not of contracts. */
  isOfMessages: boolean;
}

export interface ContractsHistoryInput extends Pick<
  ContractsBranchFrameProps,
  'isReversalHeld' | 'onStep'
> {
  store: EditorStore;
  /** A history step counts when it changes the contracts of these edges. */
  edges: readonly string[];
  isBusy: boolean;
}
