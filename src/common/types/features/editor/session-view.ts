import type { RefObject, ComponentProps, ReactNode } from 'react';
import type { Inspector } from '../../../../features/editor/inspector';
import type { Viewport } from '../../canvas/canvas-api';
import type { EditorStore } from '../../editor/store';
import type { ContractSelection } from '../../model/contracts/selection';
import type { EditorSession } from './editor-session';
import type { Session } from './project-session';
import type { ReversalGate } from './session-commands';
import type { DOC_PART } from '../../../constants/model/doc-part';

export interface SessionViewProps {
  model: EditorSession;
  session: Session;
  autosave: boolean;
  onToggleAutosave(): void;
}

/** What stands above the key of the session, for the subtree below it. */
export interface SessionHost {
  /** How the palette of the column adds a type to the open sheet. */
  addRef: RefObject<((type: string) => void) | null>;
  exportOpen: boolean;
  onExportOpen(open: boolean): void;
  /** The session `key` shows its contracts (no left column there); null: back on the sheet. */
  onContracts(key: number | null): void;
}

/** Which of the two views of the open schema is shown (architecture 3.4); not a step of the history (FR-87). */
export type EditorView = SchemaEditorView | ContractsEditorView;

export interface SchemaEditorView {
  kind: typeof DOC_PART.schema;
}

export interface ContractsEditorView {
  kind: typeof DOC_PART.contracts;
  selection: ContractSelection;
}

export interface ViewSwitchState {
  view: EditorView;
  /**
   * The sheet is still mounted, hidden, right after the contracts view was shown: taking it down is a long
   * task (PERF500 ×4: 177 ms against the 120 ms of the entry, Р-01), and it goes to a task of its own.
   */
  holdSheet: boolean;
  /** The view of the sheet at the moment of the entry: `Canvas` gets it back when the sheet is drawn again (FR-06). */
  returnViewport: Viewport | null;
  /** Counts the returns to the schema: each one puts the focus on the contracts button (FR-119). */
  returns: number;
}

export interface InspectorPaneProps extends Omit<
  ComponentProps<typeof Inspector>,
  'schema' | 'selection' | 'entry' | 'contractsBlocked'
> {
  store: EditorStore;
}

export interface SchemaBranchProps extends SessionViewProps, SessionHost {
  /** False while the branch is only kept for one more task under the contracts view: its keys are not its own then. */
  active: boolean;
  initialViewport: Viewport | undefined;
  returns: number;
  onEnterContracts(selection: ContractSelection, viewport: Viewport): void;
  reversal: ReversalGate;
}

export interface MaybeSessionViewProps extends Omit<SessionViewProps, 'session'> {
  session: Session | null;
  children?: ReactNode;
}
