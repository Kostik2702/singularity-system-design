import type { ContractsFrameParts } from '../contracts/contracts-screen';
import type { ContractSelection } from '../../model/contracts/selection';
import type { EditorSession } from './editor-session';
import type { Session } from './project-session';

export interface ContractsBranchProps {
  model: EditorSession;
  session: Session;
  autosave: boolean;
  onToggleAutosave(): void;
  selection: ContractSelection;
  onSelectionChange(next: ContractSelection): void;
  /** FR-06: back to the schema. */
  onExit(): void;
  /** True while a reversal waits for the contracts: the history stays still. Asked at the moment of the call. */
  reversalHeld?(): boolean;
  /** The same wait as a value, to draw the buttons of the history. */
  reversalPending?: boolean;
  /** One state of the export window for both views, held above them (SSD-949). */
  exportOpen?: boolean;
  onExportOpen?(open: boolean): void;
}

export interface ContractsBranchFrameProps extends ContractsBranchProps {
  parts: ContractsFrameParts;
  onStep(kind: 'undo' | 'redo', edgeIds: readonly string[]): void;
}
